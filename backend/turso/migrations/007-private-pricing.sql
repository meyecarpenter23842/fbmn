-- DB02 slice 07: seven private NET/retail/dealer pricebooks, evidence and audit tables.
-- Exact VND bigint INTEGER, numeric(5,4) source VAT TEXT and calendar DATE TEXT.
-- PostgreSQL price gates and channel scopes require runtime parity tests before production cutover.
CREATE TABLE fbmn_catalog_private__managed_price_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 actor_subject TEXT NOT NULL,
 action TEXT NOT NULL,
 list_id TEXT CHECK(length(list_id)=36 AND substr(list_id,9,1)='-' AND substr(list_id,14,1)='-' AND substr(list_id,19,1)='-' AND substr(list_id,24,1)='-' AND length(replace(list_id,'-',''))=32 AND replace(list_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 price_id TEXT CHECK(length(price_id)=36 AND substr(price_id,9,1)='-' AND substr(price_id,14,1)='-' AND substr(price_id,19,1)='-' AND substr(price_id,24,1)='-' AND length(replace(price_id,'-',''))=32 AND replace(price_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 old_value TEXT CHECK(old_value IS NULL OR json_valid(old_value)),
 new_value TEXT NOT NULL CHECK(new_value IS NULL OR json_valid(new_value)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE INDEX fbmn_catalog_private__managed_price_audit_recent_idx ON fbmn_catalog_private__managed_price_audit (created_at DESC);
CREATE TABLE fbmn_catalog_private__managed_price_list_prices (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 list_id TEXT NOT NULL CHECK(length(list_id)=36 AND substr(list_id,9,1)='-' AND substr(list_id,14,1)='-' AND substr(list_id,19,1)='-' AND substr(list_id,24,1)='-' AND length(replace(list_id,'-',''))=32 AND replace(list_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 sku_cong_ty TEXT NOT NULL,
 amount_vnd INTEGER NOT NULL,
 vat_included INTEGER NOT NULL CHECK(vat_included IN (0,1)),
 source_document TEXT NOT NULL,
 valid_from TEXT NOT NULL CHECK(valid_from IS NULL OR (length(valid_from)=10 AND valid_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(valid_from,1,4)<>'0000' AND coalesce(date(valid_from,'+0 days')=valid_from,0))),
 valid_until TEXT CHECK(valid_until IS NULL OR (length(valid_until)=10 AND valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(valid_until,1,4)<>'0000' AND coalesce(date(valid_until,'+0 days')=valid_until,0))),
 approval_state TEXT NOT NULL DEFAULT 'draft',
 approved_by TEXT,
 approved_at TEXT,
 revision INTEGER NOT NULL DEFAULT 1,
 updated_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (list_id) REFERENCES fbmn_catalog_private__managed_price_lists(id) ON DELETE RESTRICT,
 UNIQUE (list_id, sku_cong_ty, valid_from),
 PRIMARY KEY (id),
 FOREIGN KEY (sku_cong_ty) REFERENCES fbmn_catalog__skus(sku_cong_ty) ON DELETE RESTRICT,
 CHECK(amount_vnd BETWEEN 0 AND 1000000000000),
 CHECK(approval_state IN ('draft','approved')),
 CHECK(valid_until IS NULL OR valid_until>=valid_from),
 CHECK(approval_state<>'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
 CHECK(revision>=1),
 CHECK(length(trim(source_document)) BETWEEN 1 AND 300)
) STRICT;
CREATE INDEX fbmn_catalog_private__managed_price_item_idx ON fbmn_catalog_private__managed_price_list_prices (list_id, sku_cong_ty, valid_from DESC);
CREATE TABLE fbmn_catalog_private__managed_price_lists (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 list_code TEXT NOT NULL,
 list_name TEXT NOT NULL,
 note TEXT NOT NULL DEFAULT '',
 audience TEXT NOT NULL,
 channel_codes TEXT NOT NULL DEFAULT '[]' CHECK(CASE WHEN json_valid(channel_codes) THEN json_type(channel_codes)='array' ELSE 0 END),
 scope_customer_type TEXT,
 scope_customer_id TEXT CHECK(length(scope_customer_id)=36 AND substr(scope_customer_id,9,1)='-' AND substr(scope_customer_id,14,1)='-' AND substr(scope_customer_id,19,1)='-' AND substr(scope_customer_id,24,1)='-' AND length(replace(scope_customer_id,'-',''))=32 AND replace(scope_customer_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 approval_state TEXT NOT NULL DEFAULT 'draft',
 approved_by TEXT,
 approved_at TEXT,
 revision INTEGER NOT NULL DEFAULT 1,
 valid_from TEXT NOT NULL CHECK(valid_from IS NULL OR (length(valid_from)=10 AND valid_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(valid_from,1,4)<>'0000' AND coalesce(date(valid_from,'+0 days')=valid_from,0))),
 valid_until TEXT CHECK(valid_until IS NULL OR (length(valid_until)=10 AND valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(valid_until,1,4)<>'0000' AND coalesce(date(valid_until,'+0 days')=valid_until,0))),
 created_by TEXT NOT NULL,
 updated_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 priority INTEGER NOT NULL DEFAULT 100,
 UNIQUE (list_code),
 PRIMARY KEY (id),
 FOREIGN KEY (scope_customer_id) REFERENCES futurebook__customers(id) ON DELETE RESTRICT,
 CHECK(approval_state IN ('draft','approved','inactive')),
 CHECK(audience IN ('internal','consumer','dealer','mixed')),
 CHECK(CASE WHEN json_valid(channel_codes) THEN json_type(channel_codes)='array' AND json_array_length(channel_codes)<=3 ELSE 0 END),
 CHECK(valid_until IS NULL OR valid_until>=valid_from),
 CHECK(scope_customer_type IS NULL OR scope_customer_id IS NULL),
 CHECK(approval_state<>'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
 CHECK(length(list_code) BETWEEN 2 AND 40 AND substr(list_code,1,1) GLOB '[A-Z0-9]' AND list_code NOT GLOB '*[^A-Z0-9_-]*'),
 CHECK(length(trim(list_name)) BETWEEN 2 AND 120),
 CHECK(priority BETWEEN 0 AND 10000),
 CHECK(revision>=1)
) STRICT;
CREATE INDEX fbmn_catalog_private__managed_price_lists_scope_idx ON fbmn_catalog_private__managed_price_lists (audience, approval_state, valid_from);
CREATE TABLE fbmn_catalog_private__price_evidence (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 sku_cong_ty TEXT NOT NULL,
 source_document TEXT NOT NULL,
 source_kind TEXT NOT NULL,
 source_vat_rate TEXT CHECK(source_vat_rate IS NULL OR ((length(source_vat_rate)=6 AND substr(source_vat_rate,2,1)='.' AND substr(source_vat_rate,1,1) GLOB '[0-9]' AND substr(source_vat_rate,3) NOT GLOB '*[^0-9]*') OR (length(source_vat_rate)=7 AND substr(source_vat_rate,1,1)='-' AND substr(source_vat_rate,2,1) GLOB '[0-9]' AND substr(source_vat_rate,3,1)='.' AND substr(source_vat_rate,4) NOT GLOB '*[^0-9]*'))),
 effective_from TEXT CHECK(effective_from IS NULL OR (length(effective_from)=10 AND effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(effective_from,1,4)<>'0000' AND coalesce(date(effective_from,'+0 days')=effective_from,0))),
 source_price_vnd INTEGER,
 verification_status TEXT NOT NULL DEFAULT 'unverified',
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 FOREIGN KEY (sku_cong_ty) REFERENCES fbmn_catalog__skus(sku_cong_ty),
 CHECK(source_kind IN ('hs_sv_price_table','vpp_net_table','other_source')),
 CHECK(source_price_vnd IS NULL OR source_price_vnd>=0),
 CHECK(verification_status IN ('unverified','verified'))
) STRICT;
CREATE INDEX fbmn_catalog_private__price_evidence_sku_idx ON fbmn_catalog_private__price_evidence (sku_cong_ty);
CREATE TABLE fbmn_catalog_private__pricebook_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 entry_id TEXT NOT NULL CHECK(length(entry_id)=36 AND substr(entry_id,9,1)='-' AND substr(entry_id,14,1)='-' AND substr(entry_id,19,1)='-' AND substr(entry_id,24,1)='-' AND length(replace(entry_id,'-',''))=32 AND replace(entry_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 actor_subject TEXT NOT NULL,
 action TEXT NOT NULL,
 old_revision INTEGER,
 new_revision INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 old_amount_vnd INTEGER,
 new_amount_vnd INTEGER,
 old_vat_included INTEGER CHECK(old_vat_included IN (0,1)),
 new_vat_included INTEGER CHECK(new_vat_included IN (0,1)),
 source_document TEXT,
 batch_id TEXT CHECK(length(batch_id)=36 AND substr(batch_id,9,1)='-' AND substr(batch_id,14,1)='-' AND substr(batch_id,19,1)='-' AND substr(batch_id,24,1)='-' AND length(replace(batch_id,'-',''))=32 AND replace(batch_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 FOREIGN KEY (batch_id) REFERENCES fbmn_catalog_private__pricebook_import_batches(id) ON DELETE RESTRICT,
 FOREIGN KEY (entry_id) REFERENCES fbmn_catalog_private__pricebook_entries(id) ON DELETE RESTRICT,
 CHECK(action IN ('create_draft','update_draft','approve_draft')),
 CHECK((old_amount_vnd IS NULL OR old_amount_vnd>=0) AND (new_amount_vnd IS NULL OR new_amount_vnd>=0))
) STRICT;
CREATE INDEX fbmn_catalog_private__pricebook_audit_batch_idx ON fbmn_catalog_private__pricebook_audit (batch_id) WHERE batch_id IS NOT NULL;
CREATE INDEX fbmn_catalog_private__pricebook_audit_entry_history_idx ON fbmn_catalog_private__pricebook_audit (entry_id, created_at DESC);
CREATE TABLE fbmn_catalog_private__pricebook_entries (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 sku_cong_ty TEXT NOT NULL,
 price_kind TEXT NOT NULL,
 customer_id TEXT CHECK(length(customer_id)=36 AND substr(customer_id,9,1)='-' AND substr(customer_id,14,1)='-' AND substr(customer_id,19,1)='-' AND substr(customer_id,24,1)='-' AND length(replace(customer_id,'-',''))=32 AND replace(customer_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 amount_vnd INTEGER NOT NULL,
 currency TEXT NOT NULL DEFAULT 'VND',
 vat_included INTEGER NOT NULL CHECK(vat_included IN (0,1)),
 vat_rate_bps INTEGER,
 source_document TEXT NOT NULL,
 effective_from TEXT NOT NULL CHECK(effective_from IS NULL OR (length(effective_from)=10 AND effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(effective_from,1,4)<>'0000' AND coalesce(date(effective_from,'+0 days')=effective_from,0))),
 effective_until TEXT CHECK(effective_until IS NULL OR (length(effective_until)=10 AND effective_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(effective_until,1,4)<>'0000' AND coalesce(date(effective_until,'+0 days')=effective_until,0))),
 approval_state TEXT NOT NULL DEFAULT 'draft',
 revision INTEGER NOT NULL DEFAULT 1,
 updated_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 FOREIGN KEY (sku_cong_ty) REFERENCES fbmn_catalog__skus(sku_cong_ty) ON DELETE RESTRICT,
 CHECK(amount_vnd>=0),
 CHECK(approval_state IN ('draft','approved')),
 CHECK((price_kind='dealer_contract')=(customer_id IS NOT NULL)),
 CHECK(effective_until IS NULL OR effective_until>=effective_from),
 CHECK(currency='VND'),
 CHECK(price_kind IN ('source','net_internal','retail_public','dealer_contract')),
 CHECK(revision>=1),
 CHECK(length(trim(source_document)) BETWEEN 1 AND 300),
 CHECK(length(updated_by) BETWEEN 1 AND 200),
 CHECK(vat_rate_bps IS NULL OR vat_rate_bps BETWEEN 0 AND 10000)
) STRICT;
CREATE UNIQUE INDEX fbmn_catalog_private__g04_pricebook_dealer_unique ON fbmn_catalog_private__pricebook_entries (sku_cong_ty, price_kind, customer_id, effective_from) WHERE customer_id IS NOT NULL;
CREATE UNIQUE INDEX fbmn_catalog_private__g04_pricebook_non_dealer_unique ON fbmn_catalog_private__pricebook_entries (sku_cong_ty, price_kind, effective_from) WHERE customer_id IS NULL;
CREATE INDEX fbmn_catalog_private__g04_pricebook_sku_idx ON fbmn_catalog_private__pricebook_entries (sku_cong_ty, effective_from DESC);
CREATE TABLE fbmn_catalog_private__pricebook_import_batches (
 id TEXT NOT NULL CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 payload_sha256 TEXT NOT NULL,
 actor_subject TEXT NOT NULL,
 source_document TEXT NOT NULL,
 rows_total INTEGER NOT NULL,
 created_count INTEGER NOT NULL,
 updated_count INTEGER NOT NULL,
 unchanged_count INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 CHECK(length(actor_subject) BETWEEN 1 AND 200),
 CHECK(created_count+updated_count+unchanged_count=rows_total),
 CHECK(created_count>=0),
 CHECK(length(payload_sha256)=64 AND payload_sha256 NOT GLOB '*[^a-f0-9]*'),
 CHECK(rows_total BETWEEN 1 AND 1000),
 CHECK(length(source_document) BETWEEN 1 AND 300),
 CHECK(unchanged_count>=0),
 CHECK(updated_count>=0)
) STRICT;
CREATE INDEX fbmn_catalog_private__pricebook_import_batches_recent_idx ON fbmn_catalog_private__pricebook_import_batches (created_at DESC);
CREATE TRIGGER fbmn_managed_prices_channels_insert BEFORE INSERT ON fbmn_catalog_private__managed_price_lists
WHEN NOT (json_valid(NEW.channel_codes) AND
  NOT EXISTS(SELECT 1 FROM json_each(NEW.channel_codes) WHERE type<>'text' OR value NOT IN ('public_web','dealer_app','consumer_app')) AND (
   (NEW.audience='internal' AND json_array_length(NEW.channel_codes)=0 AND NEW.scope_customer_type IS NULL AND NEW.scope_customer_id IS NULL) OR
   (NEW.audience='consumer' AND json_array_length(NEW.channel_codes)>0 AND NEW.scope_customer_type IS NULL AND NEW.scope_customer_id IS NULL AND NOT EXISTS(SELECT 1 FROM json_each(NEW.channel_codes) WHERE value='dealer_app')) OR
   (NEW.audience='dealer' AND json_array_length(NEW.channel_codes)=1 AND json_extract(NEW.channel_codes,'$[0]')='dealer_app') OR
   (NEW.audience='mixed' AND json_array_length(NEW.channel_codes)>=2 AND NEW.scope_customer_type IS NULL AND NEW.scope_customer_id IS NULL AND
      EXISTS(SELECT 1 FROM json_each(NEW.channel_codes) WHERE value='dealer_app') AND
      EXISTS(SELECT 1 FROM json_each(NEW.channel_codes) WHERE value IN ('public_web','consumer_app')))
  ))
BEGIN SELECT RAISE(ABORT,'invalid price-list audience/channel scope'); END;
CREATE TRIGGER fbmn_managed_prices_channels_update BEFORE UPDATE ON fbmn_catalog_private__managed_price_lists
WHEN NOT (json_valid(NEW.channel_codes) AND
  NOT EXISTS(SELECT 1 FROM json_each(NEW.channel_codes) WHERE type<>'text' OR value NOT IN ('public_web','dealer_app','consumer_app')) AND (
   (NEW.audience='internal' AND json_array_length(NEW.channel_codes)=0 AND NEW.scope_customer_type IS NULL AND NEW.scope_customer_id IS NULL) OR
   (NEW.audience='consumer' AND json_array_length(NEW.channel_codes)>0 AND NEW.scope_customer_type IS NULL AND NEW.scope_customer_id IS NULL AND NOT EXISTS(SELECT 1 FROM json_each(NEW.channel_codes) WHERE value='dealer_app')) OR
   (NEW.audience='dealer' AND json_array_length(NEW.channel_codes)=1 AND json_extract(NEW.channel_codes,'$[0]')='dealer_app') OR
   (NEW.audience='mixed' AND json_array_length(NEW.channel_codes)>=2 AND NEW.scope_customer_type IS NULL AND NEW.scope_customer_id IS NULL AND
      EXISTS(SELECT 1 FROM json_each(NEW.channel_codes) WHERE value='dealer_app') AND
      EXISTS(SELECT 1 FROM json_each(NEW.channel_codes) WHERE value IN ('public_web','consumer_app')))
  ))
BEGIN SELECT RAISE(ABORT,'invalid price-list audience/channel scope'); END;
