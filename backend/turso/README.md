# Futurebook → Turso: DB01/DB04 migration utilities

**Status:** tools only; **NOT** a completed PostgreSQL→SQLite conversion, Turso schema, Auth migration, production data import or production cutover.

## Why a straight connection-string change is unsafe

Existing Workers use `pg` over Cloudflare Hyperdrive and PostgreSQL functions/views in schema namespaces. Managed Neon Auth and the Admin/CEO JWT verifier also depend on Neon. Turso/libSQL does not execute PL/pgSQL, PostgreSQL grants/functions, `pg_advisory_xact_lock`, PostgreSQL casts or role policies. Before cutover, replace those functions in server-side code and enforce public/private access at the API boundary. Owner decision 01/12/2026: retain the existing Neon Auth endpoint, users, credentials, sessions and JWT/JWKS unchanged. Only migrate business permission mappings (including auth_subject and actor_subject) and enforce them from Turso. Do not alter or delete Neon until parity is verified.

## Already available (can run without Neon access)

From repository root:

```sh
node backend/turso/audit-postgres.mjs
node --test backend/turso/tests/*.test.mjs
```

The audit counts blockers across source migrations. It does not claim that all migrations were applied on the live branch.

## Read-only production backup (including Neon Auth)

Before connecting, the exporter queries the Neon HTTPS API for the current default/primary `production` branch of `lively-paper-20200386` and requires the direct, enabled read-write endpoint to match the supplied URL. It connects with certificate verification and explicit connection parameters, rejecting query-based overrides. API key is supplied separately as `FBMN_NEON_API_KEY`; metadata failure or endpoint mismatch aborts before any table read. The exporter runs a **read-only, repeatable-read** PostgreSQL transaction and exports every accessible non-system table, column types, view/function definitions, indexes and constraints. Inaccessible table or query errors abort the export. Output contains sensitive customer/NET/Auth/marketing data, so it is **encrypted at rest** using AES-256-GCM with a passphrase-derived key, and created with 0600 permissions, refusing to overwrite any prior archive. Failed writes, syncs or closes remove only the newly created incomplete file; failed cleanup is reported as an error.

Run from a protected terminal/runner with Node 22+ (do **not** paste credentials or passphrases into chat/PR/logs):

```sh
cd backend/turso
npm install
# Configure these as environment variables from a secret manager:
# FBMN_NEON_API_KEY=... (Neon API key authorized to read this project metadata)
# FBMN_NEON_EXPORT_URL=postgresql://... (production branch, direct connection)
# FBMN_EXPORT_PASSPHRASE=... (unique secret, minimum 16 characters)
# FBMN_EXPORT_PATH=/secure/backups/fbmn-neon-YYYYMMDD.enc.json
npm run export:neon
npm run verify -- /secure/backups/fbmn-neon-YYYYMMDD.enc.json
```

Important: the `verify` command requires the *same* passphrase. Store the encrypted file and passphrase separately. Never commit them. This file is a snapshot **for offline migration preparation**, not a portable PostgreSQL `pg_dump` or instantly executable SQLite backup. For maximum recoverability, obtain a native `pg_dump -Fc` as a second backup if Neon access is restored.

**Additional release gates:** audited SQLite schema/transactions, replacement for PostgreSQL functions/views/RBAC, fully working Auth, transformed schema data import, row count + data checksum parity, final writes freeze/delta, public/private boundary security tests, rollback and Owner-approved cutover. None of these gates are bypassed by a successful export.

## Landing import scope (Owner decision 01/12/2026)

The encrypted backup retains all accessible non-system schemas including `neon_auth`. The landing importer never writes that schema to Turso: it skips its tables, reports `auth_tables_excluded`, and rejects every schema outside the approved business allowlist (`fbmn_admin`, `fbmn_catalog`, `fbmn_catalog_private`, `fbmn_public`, `futurebook`) before target writes. A backup with only Auth tables is rejected. No identity credentials are moved to Turso.

Export uses ISO/YMD and UTC PostgreSQL settings and raw text parsers for scalar DATE, timestamp/timestamptz, numeric and JSON/JSONB, preserving calendar dates, microseconds and exact scalar numeric/JSON text. Snapshot format v2 is required for landing import. Version 1 archives remain decryptable/verifiable for backup inspection, but must be re-exported from PostgreSQL before Turso import: legacy JSON values may have lost numeric precision or conflated JSON null with SQL NULL, and timestamps may have lost precision. Non-null JSON/JSONB cells require the raw `pg_json` tag; legacy JS values are rejected before any target transaction. Arrays, domains and final schema semantics still require live inventory and parity verification.

Landing import uses one interactive write transaction for target emptiness, DDL, batches, counts and manifest, rolling back on failures. The manifest records the original snapshot checksum plus independent SHA-256 digests of expected converted landing rows and actual target readback rows. The latter two are order-independent multisets with typed scalar values and preserve duplicate multiplicity. A mismatch rolls back the entire transaction; these checks certify landing representation, not final application schema parity. If a commit acknowledgement is lost, inspect target counts/manifest privately before retry; do not delete existing tables to force an import. Confirm the target is authorized and empty before configuring `FBMN_LANDING_CONFIRM=fbmn-production`. Do not import production data until backup and review gates are met. Remote transaction duration/limits, full data parity, FK/constraints and final schema remain unverified.

## Secure backup to private R2 (Windows operator; read-only Neon)

From the reviewed checkout on the Owner's trusted Windows machine, authenticate Wrangler to the Futurebook Cloudflare account (if not already authenticated, use `npx wrangler@4.36.0 login`), then run:

```powershell
powershell -NoProfile -File .\backend\turso\run-secure-backup.ps1 -CheckTurso
```

The script installs dependencies, requests missing credentials with hidden input, exports the encrypted file outside the Git checkout, verifies the encrypted file, uploads only ciphertext to `fbmn-db-backup/neon/YYYY/MM/DD/` using the authenticated Wrangler session, downloads the same object and compares SHA-256 before reporting R2 verification, and optionally checks Turso using SELECT only. Local encrypted original remains if upload or verification fails, and as an extra recovery copy after success. Neon API key, database credentials and the encryption passphrase are removed from the environment before invoking Wrangler. Existing process variables are restored on exit. Keep the passphrase in a separate password manager; never put it in R2, repository, or object metadata. Restrict the local backup folder to the Owner's OS account. The dedicated R2 bucket was created and checked private (r2.dev disabled, no custom domain); do not bind it to public Workers or enable public access. No automatic deletion or lifecycle expiry is configured by this change. It does not import, deploy, or modify production. Cloudflare Worker Secrets cannot be read back into the script; configure credentials through the trusted terminal/secret manager. A native encrypted pg_dump and restore test remain additional recovery gates.

The separate `npm run preflight:turso` command uses the same target validation and prints only connection status and object count, not credentials or business data.

## Isolated Cloudflare backup Worker (Owner approved 01/12/2026)

`fbmn-db-backup` Worker resource was created separately; public workers.dev, preview URLs and custom domains disabled. This source/config is not a live deployment. It uses the same verified read-only repeatable-read PostgreSQL exporter as the Windows runner, refuses RLS-filtered reads, and checks the exact reviewed 93 schema/table identities (including 9 Neon Auth tables) before table reads and before encryption. It fails closed if inventory drifts. No Turso write, no Auth change, no public HTTP endpoint. Configure `FBMN_NEON_API_KEY` and `FBMN_NEON_EXPORT_URL` as Worker-only secrets, never Git/CI/logs; require direct production owner endpoint confirmed by current Neon API. Generate a random 32-byte key inside an independent approved vault as 64 hex digits, bind it as `BACKUP_KEY` via Cloudflare Secrets Store binding (not in R2 or source); ensure an independently recoverable key copy before a real run. `FBMN_BACKUP_JOB_ID` and `FBMN_BACKUP_JOB_EXPIRES` (epoch milliseconds, at most one hour ahead) arm a single job, with R2 conditional lock; no cron by default. After reviewed build/deployment, trigger only this job; remove trigger and DB secrets after run. Read `jobs/<id>/status.json` for verified/failed, object key/count/hash only. Ciphertext readback and authenticated decryption must succeed before verified status. `raw-key-hex` AES-256-GCM archive can be decrypted by existing verify/import utilities with the vault key passed securely instead of a human passphrase. Native pg_dump/restore and application schema parity remain separate gates. **Do not run this full-snapshot implementation on Workers Free.** Free Cron CPU is 10 ms, insufficient for reliable bulk serialization/encryption. The Worker refuses to acquire a job lock or access Neon unless `FBMN_BACKUP_RUNTIME_APPROVED=paid-load-tested-v1` is set. This attestation may only be provisioned after Owner approval of any required paid tier, actual plan verification, and representative synthetic load testing within CPU/memory limits, including R2 readback. The gate is not proof of runtime capacity. A hard platform termination can leave a started lock; inspect R2 privately and use a new job ID only after confirming failure. Until those prerequisites are met, the reviewed Windows runner is the supported execution path. No upgrade has been made. Do not claim actual backup until verified R2 object exists. Build from backend/turso with `npm install --include=dev` then `npx wrangler deploy --config wrangler.backup.json --dry-run --outdir /secure/build`; deploy only after repository gates. No cron, vault, production credentials or runtime has been provisioned yet.

## DB02/DB05 — actual libSQL backend port, slice 01

`business-inventory.json` captures verified live production metadata for all 84 business tables (718 columns, 48 foreign keys, types, required/identity/default presence, constraints and indexes); no row data, no Neon Auth tables. This is a source contract, **not** a completed 84-table SQLite schema. `migrations/001-app-download.sql` implements the two app-download settings/audit tables with strict types, CHECK constraints, revision and audit identity; intentionally no seed. `app-download-repository.mjs` implements an explicit libSQL repository with transaction, revision check, rollback and audit. Admin uses the existing Neon JWT, RBAC and route validation unchanged. Public uses a narrow private `AppDownloadGateway` named service RPC when enabled, without using Turso write credentials or arbitrary SQL. Both default to existing Neon. Before cutover: apply migration with Owner approval, import verified settings and audit rows including original IDs/revisions/timestamps, reconcile counts/checksums and sequence, verify local and remote transaction behavior, deploy Admin Worker with flag off, add Public Worker service binding `APP_DOWNLOAD_GATEWAY` targeting `futurebook-mien-nam-admin-api-staging` entrypoint `AppDownloadGateway`, coordinate both `FBMN_APP_DOWNLOAD_DB=turso` flags under a write freeze and validate GET/POST/public parity. Do not set only one flag; if selected path is unavailable, fail closed, never fall back after a write failure. Current config stays Neon and contains no new service binding until approved release. No live migrations, secrets changes, or deployment in this PR. Remaining 82 table schemas, views, functions, RBAC writes and other backend paths still need ports and parity testing. Worker backup approach remains inactive; this change focuses on the database migration itself.

## DB02/DB03 — Admin RBAC schema and repository, slice 02

`migrations/002-admin-rbac.sql` explicitly ports all eight fbmn_admin tables with the production enum/defaults, PK/FK, single-owner partial index, scoped revision uniqueness, boolean/JSON and permission checks. No seeds or Auth data. `admin-rbac-repository.mjs` implements consistent actor reads, channel grants, audit and transactional staff grant/list with an injected narrow read-only Neon identity directory. It rechecks staff-management authority inside the write transaction and protects owner/self, revisions and audit rollback. Tests use isolated libSQL with synthetic subjects. The directory implementation, four live Neon-Auth-dependent function callers (including the two futurebook staging-customer functions), all Admin/CEO permission readers/writers, and coherent cutover are not yet complete: do not wire this repository to production independently. Do not copy Auth credentials, sessions or JWKS to Turso. PostgreSQL sequences, timestamp parity, remote transaction semantics and final import must still be verified. The shared exporter now unconditionally checks the exact reviewed 93-table inventory before table reads, including the local path; this does not constitute an executed backup. Owner has stopped the separate Worker backup approach. No production changes.

## DB02/DB04 — catalogue and Website settings, slices 03–04

Added explicit STRICT DDL for nine catalogue and six Website configuration/history tables. Source defaults verified against production metadata. SKU/barcode remain text; UUIDs use canonical text; numeric(5,4) confidence uses exact decimal text, not REAL. The source PostgreSQL collation is C.UTF-8. To avoid SQLite's ASCII-only casefold corrupting Vietnamese category uniqueness, catalogue expression indexes use required derived keys; the shared exporter captures exact source upper/lower keys in encrypted snapshot metadata. **The final importer must verify and populate these keys and future catalogue writers must implement verified equivalent casefold semantics before activation.** No seed rows, no public access to private tables. Website arrays use JSON text with element/bounds checks. Existing Web/Admin/CEO runtime remains unchanged for these slices, public visibility filters and all query ports remain release gates. There are now 25/84 business table DDLs (including 10 in slices 01–02); these are not 25 live migrated tables. Tests exercise schema constraints against isolated libSQL. No deployment/import or backup execution.

## DB04 — reviewed-schema rehearsal (not a remote import)

The shared exporter now captures business identity sequence states inside the encrypted snapshot without advancing sequences. New `reviewed-business-import.mjs` validates exact 93 source table identities, the reviewed column contract, exact source expression-index keys, typed row checksums and sequence high-water marks. It loads the 25 reviewed business tables in one write transaction with FK checks and independent readback; Auth is never copied. `npm run rehearse:reviewed` reads a fresh encrypted snapshot into an isolated in-memory libSQL database, reports aggregate counts only, and discards the database. No plaintext archive, remote credentials, target DB writes or live flag changes. Existing older snapshots without key/sequence metadata must be re-exported. Sequence metadata is nontransactional at source; final write freeze and reconciliation remain mandatory. This is a partial-schema rehearsal, not the full 84-table import, actual backup execution or restore of Neon Auth.

## DB05 — SEO application path (not activated)

Explicit `seo-repository.mjs` preserves Admin request validation, pagination, revision conflict, transactional audit and response fields. `FBMN_WEB_SEO_DB` defaults to `neon`. Selecting `turso` on both Admin and Public Workers requires the named private `WEB_SEO_GATEWAY` service binding to `WebSeoGateway`; only its fixed SEO projection is exposed, and Public continues to filter published catalogue/content and approved media through the existing read model. No arbitrary SQL, public Turso token, fallback after Turso error, schema seeds, UI change, or flag/binding change. The public publication model remains on Neon until its separate query port. Coordinate both flags and data freeze only after final import/parity and approval. Tests use isolated libSQL. This is one additional backend slice, not a completed cutover.

## DB02/DB05 — public editorial slice 05

`migrations/005-public-content.sql` ports all eight `fbmn_public` tables with the reviewed source columns/defaults/keys/FKs, guard checks, JSON text[] arrays and ASCII SKU casefolding. No public rows at snapshot inventory; no seeds. Reviewed rehearsal covers 33/84 business tables, 51 remain; 9 Neon Auth tables are never copied. Public view SQL, PostgreSQL regex parity, timezone normalization and all public writers still require implementation and tests before flags or production cutover.

## Reviewed source schema drift gate

`business-defaults.json` contains only 227 PostgreSQL default SQL expressions captured read-only from the reviewed 718 business columns; it contains no data rows or Neon Auth values. Every rehearsal now compares source column order/type/not-null/identity/generated/default expression, plus exact constraint and index definitions against the pinned inventory before any Turso write. Any source drift requires an audited inventory/default/schema refresh and a fresh export; do not bypass the gate. This check does not replace public view/route parity, live DB freeze or release approval.

## DB02/DB03 — Futurebook business slice 06

`migrations/006-futurebook.sql` ports 13 Futurebook customer, category, SKU, barcode, source-document, NET/quote pricing, customer price-list and Auth-subject access tables. Numeric(14,2) VND amounts remain canonical fixed-decimal TEXT, not floating-point. Protects FK/UNIQUE, reviewer and provenance checks, and partial unique approved-price indexes. No Neon Auth records are copied. The two staging approval/activation PostgreSQL functions still require safe application-layer ports; remaining work includes exact timestamp/date/collation parity, writer routes, backup and remote rehearsal. Current reviewed DDL/import rehearsal: 46/84 tables, 38 remaining; no production changes.

## DB02/DB04 — private pricebooks slice 07

`migrations/007-private-pricing.sql` ports 7 private managed-price and pricebook/evidence/audit tables. VND amounts stay signed 64-bit INTEGER (including values above JS safe integer); source VAT numeric(5,4) remains decimal TEXT. Date-effective prices, customer-scoped dealer contracts, per-SKU/date uniqueness, source document, approval states and dealer/public channel constraints have schema-level guards. Reviewed 53/84 DDLs (31 remain). No public read access or price cutover; published/approved visibility and runtime date-time/writer parity remain separate gates.

## DB02/DB05 — contact, outsourcing and chatbot slice 08

`migrations/008-contact-chatbot.sql` reviews six private intake/audit/chatbot config schemas, including consent timestamps, approved province and customer-group values, array element type+allowlists, revision checks and JSON object config. Reviewed 59/84 DDLs (25 remain). Privacy, request retention/expiry, audit updates, source timestamp and live route rewrites still require tests. No database or production change.

## DB02/DB05 — CMS and Website catalogue slice 09

`migrations/009-cms-catalogue.sql` contains 11 source-reviewed CMS/banner/slide media and Website catalogue/PDF/viewer/audit tables. Preserve R2 pointers (not binary blobs), channel/multi-slide guard checks, publication approvals and PDF visibility. Numeric viewer shadow opacity remains exact scale-two TEXT. Public media URL format, UTC microseconds, payload validation and status publication SQL views still require application parity before runtime activation. Reviewed 70/84 DDLs; 14 remain. No production data or deployment.

## DB02 — full reviewed 84-business-table DDL coverage, slice 10

`migrations/010-ceo-chat.sql` supplies the remaining 14 CEO Ads/GSC OAuth/push/mail/chat tables and a locally tested FTS5 replacement for the PostgreSQL chat GIN search index. The reviewed importer now includes **84/84 source business tables**, with all original columns, ordered source FK/PK/UNIQUE, data-level core checks and source metadata drift guards; 9 Neon Auth tables remain excluded. This is **DDL/import rehearsal code only**, not evidence of copied production data or a completed backend: 23 PostgreSQL read views, PG regex/UTC/collation semantics, four Neon Auth-linked functions, all Admin/CEO/public business routes, encryption/key availability, backup/restore, remote Turso transaction/FTS support and exact row/checksum parity remain release blockers. Do not enable flags, merge, deploy or change Auth until all gates pass and Owner approves release.

## DB02 — 23 public view projections

`migrations/011-public-views.sql` now contains explicit read-only SQLite equivalents of all 23 `fbmn_public` PostgreSQL publication views (P5 SKUs/media, public catalogue, CMS/banner, home layout, SEO, app download). They retain verified/approved/published/withdrawn gates, private-price exclusion, media cleanup and publication joins. Unit tests prove unpublished products, NET/private price and not-ready catalogues do not leak. Source datetime fields are normalized in read predicates with SQLite `julianday`; approval microsecond boundaries, collations, JSON array DTO serialization, CMS R2 path equivalence and search semantics must still pass production-like parity before switching public API bindings. No public base table binding, flag changes or production deployment.

## DB03 — staging-only Neon identity bridge

The reviewed `staging-access-repository.mjs` ports the two PostgreSQL staging customer approve/activate procedures to an Owner-only libSQL implementation. A server-only `neonDirectory.subjectExists` must verify the requested Auth subject from Neon *before* opening a Turso write transaction; the same subject, active PR14-TEST fixture, separate reviewer, approved status and pre-existing access are checked again atomically. Any activation lasts 30 minutes. Offline tests include access denial, external identity drift, disabled Owner and write rollback. **Not wired to any live Worker**; no cross-provider distributed transaction is claimed. The signed-JWT/Neon identity gateway and all runtime permission checks must cut over together; do not import Neon Auth.

## DB02 — PostgreSQL public view shape contract

`public-view-inventory.json` pins 23 current Neon production `fbmn_public.v_*` view names, result columns, source PG types and order (metadata only). Offline regression compiles every ported SQLite view, including dependent P5/CMS views, and checks column order. Result-type adaptations (PG arrays → JSON text, timestamps, numeric values, booleans) remain unproven for live Public API consumers and must be reviewed before cutover.

## DB05: allowlisted Website Turso read surface (code only)

`public-read-repository.mjs` implements the 24 fixed SQL reads behind the reviewed 23 SQLite public views. It accepts named query keys and validated typed arguments, not caller-provided SQL. PostgreSQL JSON/array/boolean projections are normalized for the existing public DTO contract; P5 product specs pass only the eight publicly needed keys. No customer, Auth, private NET-pricing or audit table is queried.

The Admin Worker exports a `PublicReadGateway` Cloudflare named service RPC. Only that Worker holds the Turso connection secret; the public Worker has no libSQL credentials and translates its fixed known `PUBLIC_READ_QUERIES` into named RPC keys. Both sides default to Neon. Activation requires the Owner-reviewed `PUBLIC_READ_GATEWAY` service binding targeting Admin's `PublicReadGateway`, matching `FBMN_PUBLIC_READ_DB=turso` flags, full snapshot/import checksum and HTTP/DTO parity for all 24 reads (including CMS slide sorting, P5 keyset media and R2), and an approved deployment. No such binding or flag was changed by this PR. The existing Neon Hyperdrive remains required for unported public intake/chat and Admin services; this is not a production cutover.

## DB05: public contact and outsourcing submission over private Turso RPC (code only)

`intake-repository.mjs` ports the two real Neon `fbmn_public.submit_contact_request` / `submit_outsourcing_request` business functions into transaction-scoped libSQL validation, consent provenance, identity normalization, and the same ten-minute anti-spam cooldown. The repository starts a write transaction **before** checking matching email / phone, then commits only after a private INSERT. Email/phone/customer text are never returned through the RPC; only a success acknowledgement is returned. The Worker gateway revalidates DTO content using the existing application validators, rather than trusting service-binding caller data. Public proxy proof, per-visitor/global rate checks and allowed origins remain in the public handler unchanged.

`PublicIntakeGateway` on the Admin Worker exposes only `submitContact` and `submitOutsourcing`. To prevent split-brain, the private Admin RPC refuses any Turso intake write unless **both** `FBMN_ADMIN_CONTACT_INBOX_DB=turso` and `FBMN_ADMIN_OUTSOURCING_INBOX_DB=turso` are present on its Worker alongside `FBMN_PUBLIC_INTAKE_DB=turso`. The public Worker has no Turso secret, defaults to Neon, and switches only with `FBMN_PUBLIC_INTAKE_DB=turso` and a reviewed internal `PUBLIC_INTAKE_GATEWAY` service binding. Missing binding or bad mode fails closed; never silently writes to Neon after a Turso failure. **Neither flag nor binding is provisioned by this code**, and no live contact request was imported or processed by Turso. Full live import/clock/anti-spam parity, load and rollback tests are required before a write cutover; a successful unit test is not proof of live transaction serialization.

## DB05: website homepage and category display settings (code only)

`website-settings-repository.mjs` ports Owner Website homepage layout, category presentation and both audit streams. The eligibility query uses the same published SKUs and catalogue families as the existing Admin PostgreSQL service and never writes the SKU records. Optimistic revision checks, published-only targets, reset behavior, JSON array validation and durable audit writes are inside one libSQL write transaction. A failed update must roll back every change.

Admin HTTP routes retain all current Neon JWT and permission gates. Their repository flags `FBMN_WEB_HOME_LAYOUT_DB` and `FBMN_WEB_CATEGORY_DISPLAY_DB` default independently to Neon; selecting Turso requires an Owner-approved import, Admin/Website read-side coordination and parity against published SKU groupings before activation. Public read projections remain on Neon unless the separately guarded `FBMN_PUBLIC_READ_DB=turso` path is also explicitly enabled. No flags, service bindings, production data or live database sessions were changed here.

## DB05: private Admin contact and outsourcing inbox (code only)

`inbox-repository.mjs` ports the existing contact/outsourcing Owner inbox as an Admin-only private connection. Reads preserve 50-row pagination, consent and private fields in the authenticated Admin response, and delete records older than 90 days with a corresponding `expire` audit row in the same write transaction. Status changes compare the expected current state, atomically write the `handled`/`reopen`/ `delete` history, and roll back if any audit fails. They never expose PII through the public Website RPC.

The existing Admin Worker keeps its verified Neon Auth JWT, actor role and granular permission checks. New flags `FBMN_ADMIN_CONTACT_INBOX_DB` and `FBMN_ADMIN_OUTSOURCING_INBOX_DB` default to Neon. Do not switch the public intake flag `FBMN_PUBLIC_INTAKE_DB` until both corresponding private Admin inboxes and downstream CEO/private readers are ready against the **same fully imported and verified Turso database**. No flags, bindings, production data or deployment change occurred.

## DB05: draft-only private pricebook over Turso (additional vertical slice)

`pricebook-repository.mjs` ports the Owner/Admin/pricing read and Owner/write `/v1/admin/pricing/entries` GET, POST and PATCH contract. It never exposes pricebook data to the Public Worker. Decimal VND amounts are returned as strings, and libSQL is created with **`intMode:"bigint"`** so imported 64-bit amounts are never rounded. SKU strings (including leading zeroes), four price kinds, dealer-only Owner visibility, draft-only changes, effective-calendar dates, revision checks, and atomic price/audit rollback are covered by libSQL integration and HTTP route tests.

The `FBMN_PRICEBOOK_DB` flag is **Neon by default**, and the new Turso repository is not active in production. **Do not enable this one flag independently:** `/v1/admin/pricing/managed/**`, `/v1/admin/pricing/bulk/**`, other catalogue/CEO consumers and the business RBAC layer are still on PostgreSQL; enabling only this route would split prices between two databases. Full pricebook import, value-level checksums and source/target API parity must finish before a coordinated Owner-approved switch. Neon Auth remains authoritative. No production changes or database import here.

## DB04: independent 84/84-table remote import and readback gate

`import-reviewed-live.mjs` is an opt-in, operator-side **encrypted backup → empty Turso** importer. Its default action is `precheck`, which decrypts and verifies the complete 93-table archive, rejects any schema/table/default/index drift, checks the target is empty and does **not** mutate it. `verify` independently re-reads an already imported Turso database and compares source-derived SHA checksums for every column in all 84 business tables, 23 public views, original 64-bit sequence high-water marks, foreign keys, and the complete physical table allowlist. Neither mode prints rows, NET amounts, Auth data, credentials or the archive.

**APPLY is disabled without all three explicit safety attestations**: `FBMN_REVIEWED_IMPORT_ACTION=apply`, `FBMN_REVIEWED_IMPORT_APPROVAL=APPLY_84_BUSINESS_TABLES_TO_EMPTY_TURSO`, `FBMN_SOURCE_WRITES_FROZEN=true` and `FBMN_EXTERNAL_ENCRYPTED_BACKUP_RESTORED=true`. The restored-backup and write-freeze confirmations must reflect actual evidence; setting strings alone is not a recovery test. The process requires `FBMN_EXPORT_PATH` pointing to the encrypted full-source `.enc.json`, a separate `FBMN_EXPORT_PASSPHRASE`, and target URL/token in the protected local runtime (not chat/PR/CI). All preflight source/schema validation happens before the first write. The only write destination is the validated, **empty** Turso database; no Neon SQL writes or Auth migration.

The loader uses the reviewed DDL, 84 business tables, 9 explicitly excluded Neon Auth tables and a single business-data transaction, then performs an independent, post-commit readback. A failed DDL/remote transaction or checksum must **fail closed**; do not reuse or force-clean an incompletely populated target, and do not activate API flags. Actual remote libSQL transaction/PRAGMA support, backup restore and live source/target checksum, GDPR/NET parity, API parity, final changes freeze, CEO routing and Owner-approved release remain required. **No production import or cutover was run by this PR.**
