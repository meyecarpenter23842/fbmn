# Futurebook → Turso: DB01/DB04 migration utilities

**Status:** tools only; **NOT** a completed PostgreSQL→SQLite conversion, Turso schema, Auth migration, production data import or production cutover.

## Why a straight connection-string change is unsafe

Existing Workers use `pg` over Cloudflare Hyperdrive and PostgreSQL functions/views in schema namespaces. Managed Neon Auth and the Admin/CEO JWT verifier also depend on Neon. Turso/libSQL does not execute PL/pgSQL, PostgreSQL grants/functions, `pg_advisory_xact_lock`, PostgreSQL casts or role policies. Before cutover, replace those functions in server-side code and enforce public/private access at the API boundary. Port user identity and permissions separately. Do not alter or delete Neon until parity is verified.

## Already available (can run without Neon access)

From repository root:

```sh
node backend/turso/audit-postgres.mjs
node --test backend/turso/tests/*.test.mjs
```

The audit counts blockers across source migrations. It does not claim that all migrations were applied on the live branch.

## Once the original Neon production can be read

The exporter runs a **read-only, repeatable-read** PostgreSQL transaction and exports every accessible non-system table, column types, view/function definitions, indexes and constraints. Inaccessible table or query errors abort the export. Output contains sensitive customer/NET/Auth/marketing data, so it is **encrypted at rest** using AES-256-GCM with a passphrase-derived key, and created with 0600 permissions, refusing to overwrite any prior archive.

Run from a protected terminal/runner with Node 22+ (do **not** paste credentials or passphrases into chat/PR/logs):

```sh
cd backend/turso
npm install
# Configure these as environment variables from a secret manager:
# FBMN_NEON_EXPORT_URL=postgresql://... (production branch, direct connection)
# FBMN_EXPORT_PASSPHRASE=... (unique secret, minimum 16 characters)
# FBMN_EXPORT_PATH=/secure/backups/fbmn-neon-YYYYMMDD.enc.json
npm run export:neon
npm run verify -- /secure/backups/fbmn-neon-YYYYMMDD.enc.json
```

Important: the `verify` command requires the *same* passphrase. Store the encrypted file and passphrase separately. Never commit them. This file is a snapshot **for offline migration preparation**, not a portable PostgreSQL `pg_dump` or instantly executable SQLite backup. For maximum recoverability, obtain a native `pg_dump -Fc` as a second backup if Neon access is restored.

**Additional release gates:** audited SQLite schema/transactions, replacement for PostgreSQL functions/views/RBAC, fully working Auth, transformed schema data import, row count + data checksum parity, final writes freeze/delta, public/private boundary security tests, rollback and Owner-approved cutover. None of these gates are bypassed by a successful export.
