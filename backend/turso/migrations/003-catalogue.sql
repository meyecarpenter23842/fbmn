-- DB02-03: reviewed fbmn_catalog schema, no seeds and no price/identity data.
-- Derived fold keys MUST be populated from source lower/upper at migration.
-- SQLite's built-in lower/upper is ASCII-only; future writers must implement
-- and verify equivalent Unicode case mapping before this slice is enabled.
-- confidence is exact scale-4 decimal TEXT; never use binary float for import.
CREATE TABLE fbmn_catalog__categories (
 id TEXT NOT NULL PRIMARY KEY DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND instr(id,char(0))=0),
 parent_id TEXT REFERENCES fbmn_catalog__categories(id) ON DELETE RESTRICT,
 category_label TEXT NOT NULL CHECK(length(trim(category_label)) BETWEEN 1 AND 160),
 category_label_fold_key TEXT NOT NULL CHECK(length(category_label_fold_key)>0 AND instr(category_label_fold_key,char(0))=0),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 category_code TEXT NOT NULL UNIQUE CHECK(length(category_code) BETWEEN 2 AND 32 AND substr(category_code,1,1) GLOB '[A-Z0-9]' AND category_code NOT GLOB '*[^A-Z0-9_-]*' AND instr(category_code,char(0))=0)
) STRICT;
CREATE INDEX fbmn_catalog__categories_parent_idx ON fbmn_catalog__categories(parent_id);
CREATE UNIQUE INDEX fbmn_catalog__category_sibling_name_unique ON fbmn_catalog__categories(COALESCE(parent_id,'00000000-0000-0000-0000-000000000000'),category_label_fold_key);
CREATE TABLE fbmn_catalog__families (
 id TEXT NOT NULL PRIMARY KEY DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND instr(id,char(0))=0),
 family_label TEXT NOT NULL CHECK(length(trim(family_label)) BETWEEN 1 AND 160),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
 family_code TEXT NOT NULL UNIQUE CHECK(length(family_code) BETWEEN 2 AND 32 AND substr(family_code,1,1) GLOB '[A-Z0-9]' AND family_code NOT GLOB '*[^A-Z0-9_-]*' AND instr(family_code,char(0))=0)
) STRICT;
CREATE TABLE fbmn_catalog__import_batches (
 id TEXT NOT NULL PRIMARY KEY DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND instr(id,char(0))=0),
 source_filename TEXT NOT NULL,
 source_sha256 TEXT CHECK(source_sha256 IS NULL OR (length(source_sha256)=64 AND source_sha256 NOT GLOB '*[^a-f0-9]*' AND instr(source_sha256,char(0))=0)),
 actor_subject TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'preview' CHECK(status IN ('preview','approved','applied','cancelled')),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 applied_at TEXT
) STRICT;
CREATE TABLE fbmn_catalog__media_assets (
 id TEXT NOT NULL PRIMARY KEY DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND instr(id,char(0))=0),
 source_filename TEXT NOT NULL CHECK(length(source_filename) BETWEEN 1 AND 500),
 r2_key TEXT UNIQUE,
 mime_type TEXT CHECK(mime_type IS NULL OR mime_type IN ('image/jpeg','image/png','image/webp','image/avif')),
 file_sha256 TEXT CHECK(file_sha256 IS NULL OR (length(file_sha256)=64 AND file_sha256 NOT GLOB '*[^a-f0-9]*' AND instr(file_sha256,char(0))=0)),
 review_status TEXT NOT NULL DEFAULT 'unreviewed' CHECK(review_status IN ('unreviewed','approved','rejected')),
 reviewed_by TEXT,
 reviewed_at TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 CHECK(review_status<>'approved' OR (r2_key IS NOT NULL AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
) STRICT;
CREATE TABLE fbmn_catalog__skus (
 sku_cong_ty TEXT NOT NULL PRIMARY KEY CHECK(length(sku_cong_ty) BETWEEN 1 AND 80 AND sku_cong_ty=trim(sku_cong_ty) AND instr(sku_cong_ty,char(0))=0 AND sku_cong_ty NOT GLOB ('*['||char(1)||'-'||char(31)||char(127)||'-'||char(159)||']*')),
 sku_fold_key TEXT NOT NULL UNIQUE CHECK(length(sku_fold_key)>0 AND instr(sku_fold_key,char(0))=0),
 family_id TEXT REFERENCES fbmn_catalog__families(id),
 ten_goc_xnt TEXT,
 ten_goc_bang_gia TEXT,
 ten_san_pham TEXT,
 barcode TEXT,
 paper_size TEXT,
 product_spec TEXT NOT NULL DEFAULT '{}' CHECK(CASE WHEN json_valid(product_spec) THEN json_type(product_spec)='object' ELSE 0 END),
 evidence TEXT NOT NULL DEFAULT '{}' CHECK(CASE WHEN json_valid(evidence) THEN json_type(evidence)='object' ELSE 0 END),
 price_verification TEXT NOT NULL DEFAULT 'unverified' CHECK(price_verification IN ('unverified','source_checked')),
 review_status TEXT NOT NULL DEFAULT 'draft' CHECK(review_status IN ('draft','needs_review','approved','withdrawn')),
 reviewed_by TEXT,
 reviewed_at TEXT,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 category_id TEXT REFERENCES fbmn_catalog__categories(id) ON DELETE RESTRICT,
 CHECK(ten_goc_xnt IS NOT NULL OR ten_goc_bang_gia IS NOT NULL OR ten_san_pham IS NOT NULL),
 CHECK(review_status<>'approved' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
) STRICT;
CREATE INDEX fbmn_catalog__skus_category_idx ON fbmn_catalog__skus(category_id);
CREATE INDEX fbmn_catalog__skus_review_status_idx ON fbmn_catalog__skus(review_status,updated_at DESC);
CREATE TABLE fbmn_catalog__publications (
 sku_cong_ty TEXT NOT NULL REFERENCES fbmn_catalog__skus(sku_cong_ty) ON DELETE RESTRICT,
 channel_code TEXT NOT NULL REFERENCES fbmn_admin__channels(code),
 state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','approved','published','hidden')),
 approved_by TEXT,
 approved_at TEXT,
 published_at TEXT,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
 PRIMARY KEY(sku_cong_ty,channel_code),
 CHECK(state NOT IN ('approved','published') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
 CHECK(state<>'published' OR published_at IS NOT NULL)
) STRICT;
CREATE INDEX fbmn_catalog__publications_visible_idx ON fbmn_catalog__publications(channel_code,state,sku_cong_ty) WHERE state='published';
CREATE TABLE fbmn_catalog__sku_media (
 sku_cong_ty TEXT NOT NULL REFERENCES fbmn_catalog__skus(sku_cong_ty) ON DELETE RESTRICT,
 asset_id TEXT NOT NULL REFERENCES fbmn_catalog__media_assets(id) ON DELETE RESTRICT,
 media_role TEXT NOT NULL DEFAULT 'cover' CHECK(media_role IN ('cover','detail','support')),
 sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order BETWEEN 0 AND 2147483647),
 match_method TEXT NOT NULL CHECK(match_method IN ('filename_exact','document_exact','name_inferred','manual','shared_candidate')),
 confidence TEXT CHECK(confidence IS NULL OR confidence='1.0000' OR (length(confidence)=6 AND confidence GLOB '0.[0-9][0-9][0-9][0-9]' AND instr(confidence,char(0))=0)),
 review_status TEXT NOT NULL DEFAULT 'pending' CHECK(review_status IN ('pending','approved','rejected')),
 reviewed_by TEXT,
 reviewed_at TEXT,
 PRIMARY KEY(sku_cong_ty,asset_id),
 CHECK(review_status<>'approved' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
) STRICT;
CREATE INDEX fbmn_catalog__sku_media_asset_idx ON fbmn_catalog__sku_media(asset_id);
CREATE UNIQUE INDEX fbmn_catalog__sku_media_single_cover ON fbmn_catalog__sku_media(sku_cong_ty) WHERE media_role='cover';
CREATE INDEX fbmn_catalog__sku_media_sort ON fbmn_catalog__sku_media(sku_cong_ty,sort_order,asset_id);
CREATE TABLE fbmn_catalog__media_cleanup_jobs (
 asset_id TEXT NOT NULL PRIMARY KEY REFERENCES fbmn_catalog__media_assets(id) ON DELETE CASCADE,
 r2_key TEXT NOT NULL,
 sku_cong_ty TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE TABLE fbmn_catalog__audit_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 actor_subject TEXT NOT NULL,
 sku_cong_ty TEXT,
 operation TEXT NOT NULL,
 before_json TEXT CHECK(before_json IS NULL OR json_valid(before_json)),
 after_json TEXT CHECK(after_json IS NULL OR json_valid(after_json)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE INDEX fbmn_catalog__audit_by_sku_idx ON fbmn_catalog__audit_events(sku_cong_ty,created_at DESC);
