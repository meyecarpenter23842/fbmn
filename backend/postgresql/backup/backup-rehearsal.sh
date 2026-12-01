#!/usr/bin/env bash
# PostgreSQL VPS rehearsal backup. Only encrypted ciphertext is written to disk or R2.
# Install as a reviewed local file; never use source Neon or dump neon_auth/user mappings.
set -Eeuo pipefail
umask 077
export PATH=/usr/local/bin:/usr/bin:/bin

db=fbmn_rehearsal
root=/var/lib/fbmn-db-backup
recipients=/etc/fbmn-backup/recipients.txt
config=/etc/fbmn-backup/rclone.conf
remote='fbmn-r2:fbmn-db-backup/rehearsal'
for bin in pg_dump age rclone sha256sum flock mktemp stat; do
  command -v "$bin" >/dev/null || { echo "Missing backup tool: $bin" >&2; exit 1; }
done
test -r "$recipients" && test -r "$config" && test -d "$root"
test "$(stat -c '%a' "$config")" = 600 || { echo "Rclone config must have mode 600" >&2; exit 1; }
exec 9>"$root/.backup.lock"
flock -n 9 || { echo "Backup already running" >&2; exit 1; }

# Enforce local peer connection; inherited environment must not redirect pg_dump.
unset PGPASSWORD PGPASSFILE PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGDATABASE PGHOST PGPORT PGUSER
export PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="fbmn_rehearsal-$stamp.dump.age"
work="$(mktemp -d "$root/.backup.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
file="$work/$name"
# Custom format archives stream directly to age; pipefail detects pg_dump or encryption failures.
pg_dump --format=custom --no-password --dbname="$db" \
  --schema=fbmn_admin --schema=fbmn_catalog --schema=fbmn_catalog_private \
  --schema=fbmn_public --schema=futurebook | age -R "$recipients" -o "$file"
test -s "$file"
digest="$(sha256sum "$file" | awk '{print $1}')"
printf '%s  %s\n' "$digest" "$name" > "$work/$name.sha256"

# Unique names + immutable uploads; verify actual bytes read from object storage.
rclone --config "$config" copyto --immutable "$file" "$remote/$name" --retries 2
actual="$(rclone --config "$config" cat "$remote/$name" | sha256sum | awk '{print $1}')"
test "$digest" = "$actual" || { echo "R2 ciphertext checksum mismatch" >&2; exit 1; }
rclone --config "$config" copyto --immutable "$work/$name.sha256" "$remote/$name.sha256" --retries 2
printf 'Encrypted rehearsal backup verified: %s SHA256=%s\n' "$name" "$digest"
