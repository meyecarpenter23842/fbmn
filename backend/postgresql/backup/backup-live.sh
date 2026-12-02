#!/usr/bin/env bash
# Fixed live-candidate business backup, separate from rehearsal. No plaintext dump.
set -Eeuo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin
db=fbmn_live
root=/var/lib/fbmn-db-backup
live="$root/live"
recipients=/etc/fbmn-backup/recipients.txt
config=/etc/fbmn-backup/rclone.conf
manifest_sql=/usr/local/libexec/fbmn-capture-business-manifest.sql
remote='fbmn-r2:fbmn-db-backup/live'
for bin in psql pg_dump age rclone sha256sum flock mktemp stat cmp awk grep wc ln install; do
 command -v "$bin" >/dev/null || { echo "Missing backup tool: $bin" >&2; exit 1; }
done
test "$(id -un)" = postgres
test -r "$recipients" && test -r "$config" && test -r "$manifest_sql" && test -d "$root"
test ! -L "$root" && test ! -L "$live"
test "$(stat -c '%a' "$config")" = 600 || { echo 'Rclone config must have mode 600' >&2; exit 1; }
install -d -m 0700 "$live"
# Same lock as the already installed rehearsal service, so their work cannot overlap.
exec 9>"$root/.backup.lock"
flock -n 9 || { echo 'Backup already running' >&2; exit 1; }
unset PGPASSWORD PGPASSFILE PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGDATABASE PGHOST PGPORT PGUSER
export PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres
export PGCONNECT_TIMEOUT=5
identity="$(psql -X -qAt -F '|' -w -v ON_ERROR_STOP=1 --dbname="$db" -c \
 "SELECT current_database(),current_user,session_user,inet_server_addr() IS NULL,current_setting('server_version_num')::integer/10000,d.datlocprovider,d.datlocale,d.datcollversion,pg_database_collation_actual_version(d.oid) FROM pg_database d WHERE d.datname=current_database()")"
test "$identity" = 'fbmn_live|postgres|postgres|t|18|b|C.UTF-8|1|1' || { echo 'Unexpected live database identity or locale' >&2; exit 1; }
# This is a pre-cutover candidate backup. Do not silently turn it into a
# busy-production backup: the manifest comparison below requires a stable target.
active="$(psql -X -qAt -w -v ON_ERROR_STOP=1 --dbname="$db" -c \
 "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' AND xact_start IS NOT NULL")"
test "$active" = 0 || { echo 'Live candidate has another active transaction; stop and inspect' >&2; exit 1; }
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="fbmn_live-$stamp.dump.age"
work="$(mktemp -d "$live/.backup.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
file="$work/$name"
capture() {
 psql -X -qAt -F '|' -w -v ON_ERROR_STOP=1 --dbname="$db" -f "$manifest_sql" > "$1"
 test "$(grep -c '^OBJECT|' "$1")" = 104
 test "$(grep -c '^SCHEMA|' "$1")" = 5
 test "$(wc -l < "$1")" = 109
}
capture "$work/before.manifest"
# pg_dump streams only the five business schemas through age, never the Auth
# schema, foreign server/user mapping password, global roles or a plaintext file.
pg_dump --format=custom --no-password --lock-wait-timeout=5s --dbname="$db" \
 --schema=fbmn_admin --schema=fbmn_catalog --schema=fbmn_catalog_private \
 --schema=fbmn_public --schema=futurebook | age -R "$recipients" -o "$file"
test -s "$file"
capture "$work/after.manifest"
cmp -s "$work/before.manifest" "$work/after.manifest" || { echo 'Live manifest changed across backup; retry only after investigation' >&2; exit 1; }
digest="$(sha256sum "$file" | awk '{print $1}')"
printf '%s  %s\n' "$digest" "$name" > "$work/$name.sha256"
# Hard links fail if the destination exists; preserve a private local encrypted
# recovery copy even if the R2 upload fails. Never overwrite old snapshots.
ln -- "$file" "$live/$name"
ln -- "$work/$name.sha256" "$live/$name.sha256"
ln -- "$work/after.manifest" "$live/$name.manifest"
rclone --config "$config" copyto --immutable "$live/$name" "$remote/$name" --retries 2
actual="$(rclone --config "$config" cat "$remote/$name" | sha256sum | awk '{print $1}')"
test "$digest" = "$actual" || { echo 'R2 ciphertext checksum mismatch' >&2; exit 1; }
rclone --config "$config" copyto --immutable "$live/$name.sha256" "$remote/$name.sha256" --retries 2
rclone --config "$config" cat "$remote/$name.sha256" | cmp -s - "$live/$name.sha256"
# Only summary hashes leave the VPS terminal; detailed manifest stays local.
grep '^SCHEMA|' "$live/$name.manifest"
printf 'FBMN_LIVE_BACKUP_PASS %s SHA256=%s\n' "$name" "$digest"
