-- DB02 slice 06: thirteen Futurebook customer, SKU, price-list and Auth-subject mapping tables.
-- Source of truth: audited PostgreSQL metadata, 2026-12-01. No row seeds, no Neon Auth.
-- VND numeric(14,2) is decimal TEXT with two fractional digits, NEVER binary floating point.
-- Timestamps require UTC/canonical comparison parity before any live writer cutover.
CREATE TABLE futurebook__categories (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 slug TEXT NOT NULL,
 name TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 UNIQUE (slug),
 CHECK(trim(name)<>''),
 CHECK(slug IN ('tap-hs-sv','van-phong-pham'))
) STRICT;
CREATE TABLE futurebook__customer_contacts (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 customer_id TEXT NOT NULL CHECK(length(customer_id)=36 AND substr(customer_id,9,1)='-' AND substr(customer_id,14,1)='-' AND substr(customer_id,19,1)='-' AND substr(customer_id,24,1)='-' AND replace(customer_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(customer_id,'-',''))=32),
 contact_name TEXT NOT NULL,
 phone TEXT,
 email TEXT,
 is_primary INTEGER NOT NULL DEFAULT 0 CHECK(is_primary IN (0,1)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (customer_id) REFERENCES futurebook__customers(id) ON DELETE CASCADE,
 PRIMARY KEY (id),
 CHECK(phone IS NOT NULL OR email IS NOT NULL),
 CHECK(trim(contact_name)<>'')
) STRICT;
CREATE INDEX futurebook__customer_contacts_customer_idx ON futurebook__customer_contacts (customer_id);
CREATE UNIQUE INDEX futurebook__customer_contacts_one_primary_uidx ON futurebook__customer_contacts (customer_id) WHERE is_primary = 1;
CREATE TABLE futurebook__customer_price_lists (
 customer_id TEXT NOT NULL CHECK(length(customer_id)=36 AND substr(customer_id,9,1)='-' AND substr(customer_id,14,1)='-' AND substr(customer_id,19,1)='-' AND substr(customer_id,24,1)='-' AND replace(customer_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(customer_id,'-',''))=32),
 price_list_id TEXT NOT NULL CHECK(length(price_list_id)=36 AND substr(price_list_id,9,1)='-' AND substr(price_list_id,14,1)='-' AND substr(price_list_id,19,1)='-' AND substr(price_list_id,24,1)='-' AND replace(price_list_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(price_list_id,'-',''))=32),
 assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (customer_id) REFERENCES futurebook__customers(id) ON DELETE CASCADE,
 PRIMARY KEY (customer_id, price_list_id),
 FOREIGN KEY (price_list_id) REFERENCES futurebook__price_lists(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX futurebook__customer_price_lists_list_idx ON futurebook__customer_price_lists (price_list_id);
CREATE TABLE futurebook__customers (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 customer_code TEXT NOT NULL,
 display_name TEXT NOT NULL,
 customer_type TEXT NOT NULL,
 tax_code TEXT,
 province TEXT,
 address TEXT,
 status TEXT NOT NULL DEFAULT 'pending',
 notes TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 UNIQUE (customer_code),
 PRIMARY KEY (id),
 CHECK(trim(customer_code)<>''),
 CHECK(trim(display_name)<>''),
 CHECK(customer_type IN ('distributor','dealer','bookstore','school','enterprise','factory','other')),
 CHECK(status IN ('pending','active','inactive'))
) STRICT;
CREATE INDEX futurebook__customers_tax_code_idx ON futurebook__customers (tax_code);
CREATE INDEX futurebook__customers_type_status_idx ON futurebook__customers (customer_type, status);
CREATE TABLE futurebook__price_lists (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 list_code TEXT NOT NULL,
 name TEXT NOT NULL,
 price_basis TEXT NOT NULL,
 currency TEXT NOT NULL DEFAULT 'VND',
 is_active INTEGER NOT NULL DEFAULT 0 CHECK(is_active IN (0,1)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 UNIQUE (list_code),
 PRIMARY KEY (id),
 CHECK(currency='VND'),
 CHECK(trim(list_code)<>''),
 CHECK(trim(name)<>''),
 CHECK(price_basis IN ('NET','BAO_GIA'))
) STRICT;
CREATE TABLE futurebook__product_assets (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 product_id TEXT NOT NULL CHECK(length(product_id)=36 AND substr(product_id,9,1)='-' AND substr(product_id,14,1)='-' AND substr(product_id,19,1)='-' AND substr(product_id,24,1)='-' AND replace(product_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(product_id,'-',''))=32),
 r2_bucket TEXT NOT NULL DEFAULT 'fbmn',
 r2_key TEXT NOT NULL,
 alt_text TEXT,
 display_order INTEGER NOT NULL DEFAULT 0,
 is_cover INTEGER NOT NULL DEFAULT 0 CHECK(is_cover IN (0,1)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 FOREIGN KEY (product_id) REFERENCES futurebook__products(id) ON DELETE CASCADE,
 UNIQUE (r2_bucket, r2_key),
 CHECK(display_order>=0),
 CHECK(r2_bucket='fbmn'),
 CHECK(trim(r2_key)<>'')
) STRICT;
CREATE INDEX futurebook__product_assets_product_order_idx ON futurebook__product_assets (product_id, display_order);
CREATE TABLE futurebook__products (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 category_id TEXT NOT NULL CHECK(length(category_id)=36 AND substr(category_id,9,1)='-' AND substr(category_id,14,1)='-' AND substr(category_id,19,1)='-' AND substr(category_id,24,1)='-' AND replace(category_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(category_id,'-',''))=32),
 model_code TEXT,
 name TEXT NOT NULL,
 description TEXT,
 publication_status TEXT NOT NULL DEFAULT 'draft',
 source_document_id TEXT CHECK(length(source_document_id)=36 AND substr(source_document_id,9,1)='-' AND substr(source_document_id,14,1)='-' AND substr(source_document_id,19,1)='-' AND substr(source_document_id,24,1)='-' AND replace(source_document_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(source_document_id,'-',''))=32),
 source_row_ref TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (category_id) REFERENCES futurebook__categories(id) ON DELETE RESTRICT,
 PRIMARY KEY (id),
 FOREIGN KEY (source_document_id) REFERENCES futurebook__source_documents(id) ON DELETE RESTRICT,
 CHECK(trim(name)<>''),
 CHECK(publication_status IN ('draft','published','archived')),
 CHECK(publication_status<>'published' OR source_document_id IS NOT NULL)
) STRICT;
CREATE INDEX futurebook__products_category_status_idx ON futurebook__products (category_id, publication_status);
CREATE TABLE futurebook__sku_barcodes (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 sku_id TEXT NOT NULL CHECK(length(sku_id)=36 AND substr(sku_id,9,1)='-' AND substr(sku_id,14,1)='-' AND substr(sku_id,19,1)='-' AND substr(sku_id,24,1)='-' AND replace(sku_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(sku_id,'-',''))=32),
 barcode TEXT NOT NULL,
 source_document_id TEXT CHECK(length(source_document_id)=36 AND substr(source_document_id,9,1)='-' AND substr(source_document_id,14,1)='-' AND substr(source_document_id,19,1)='-' AND substr(source_document_id,24,1)='-' AND replace(source_document_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(source_document_id,'-',''))=32),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 UNIQUE (sku_id, barcode),
 FOREIGN KEY (sku_id) REFERENCES futurebook__skus(id) ON DELETE CASCADE,
 FOREIGN KEY (source_document_id) REFERENCES futurebook__source_documents(id) ON DELETE RESTRICT,
 CHECK(trim(barcode)<>'')
) STRICT;
CREATE INDEX futurebook__sku_barcodes_lookup_idx ON futurebook__sku_barcodes (barcode);
CREATE TABLE futurebook__sku_prices (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 sku_id TEXT NOT NULL CHECK(length(sku_id)=36 AND substr(sku_id,9,1)='-' AND substr(sku_id,14,1)='-' AND substr(sku_id,19,1)='-' AND substr(sku_id,24,1)='-' AND replace(sku_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(sku_id,'-',''))=32),
 price_list_id TEXT NOT NULL CHECK(length(price_list_id)=36 AND substr(price_list_id,9,1)='-' AND substr(price_list_id,14,1)='-' AND substr(price_list_id,19,1)='-' AND substr(price_list_id,24,1)='-' AND replace(price_list_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(price_list_id,'-',''))=32),
 source_document_id TEXT NOT NULL CHECK(length(source_document_id)=36 AND substr(source_document_id,9,1)='-' AND substr(source_document_id,14,1)='-' AND substr(source_document_id,19,1)='-' AND substr(source_document_id,24,1)='-' AND replace(source_document_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(source_document_id,'-',''))=32),
 source_row_ref TEXT,
 amount_vnd TEXT NOT NULL CHECK(instr(amount_vnd,'.') BETWEEN 2 AND 13 AND length(amount_vnd)-instr(amount_vnd,'.')=2 AND substr(amount_vnd,1,instr(amount_vnd,'.')-1) NOT GLOB '*[^0-9]*' AND substr(amount_vnd,instr(amount_vnd,'.')+1) NOT GLOB '*[^0-9]*'),
 includes_vat INTEGER NOT NULL CHECK(includes_vat IN (0,1)),
 vat_rate_bps INTEGER,
 approval_status TEXT NOT NULL DEFAULT 'draft',
 approved_by TEXT,
 approved_at TEXT,
 valid_from TEXT,
 valid_until TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 FOREIGN KEY (price_list_id) REFERENCES futurebook__price_lists(id) ON DELETE RESTRICT,
 FOREIGN KEY (sku_id) REFERENCES futurebook__skus(id) ON DELETE RESTRICT,
 FOREIGN KEY (source_document_id) REFERENCES futurebook__source_documents(id) ON DELETE RESTRICT,
 CHECK(approval_status IN ('draft','approved','superseded','rejected')),
 CHECK(approval_status<>'approved' OR (approved_by IS NOT NULL AND trim(approved_by)<>'' AND approved_at IS NOT NULL)),
 CHECK(valid_until IS NULL OR valid_from IS NULL OR julianday(valid_until)>julianday(valid_from)),
 CHECK(vat_rate_bps IS NULL OR vat_rate_bps BETWEEN 0 AND 10000)
) STRICT;
CREATE INDEX futurebook__sku_prices_list_status_idx ON futurebook__sku_prices (price_list_id, approval_status);
CREATE UNIQUE INDEX futurebook__sku_prices_one_approved_per_list_uidx ON futurebook__sku_prices (sku_id, price_list_id) WHERE approval_status = 'approved';
CREATE TABLE futurebook__skus (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 product_id TEXT NOT NULL CHECK(length(product_id)=36 AND substr(product_id,9,1)='-' AND substr(product_id,14,1)='-' AND substr(product_id,19,1)='-' AND substr(product_id,24,1)='-' AND replace(product_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(product_id,'-',''))=32),
 sku_code TEXT NOT NULL,
 description TEXT,
 pack_description TEXT,
 unit_of_measure TEXT,
 specifications TEXT NOT NULL DEFAULT '{}',
 publication_status TEXT NOT NULL DEFAULT 'draft',
 source_document_id TEXT CHECK(length(source_document_id)=36 AND substr(source_document_id,9,1)='-' AND substr(source_document_id,14,1)='-' AND substr(source_document_id,19,1)='-' AND substr(source_document_id,24,1)='-' AND replace(source_document_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(source_document_id,'-',''))=32),
 source_row_ref TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 FOREIGN KEY (product_id) REFERENCES futurebook__products(id) ON DELETE RESTRICT,
 UNIQUE (sku_code),
 FOREIGN KEY (source_document_id) REFERENCES futurebook__source_documents(id) ON DELETE RESTRICT,
 CHECK(publication_status IN ('draft','published','archived')),
 CHECK(publication_status<>'published' OR source_document_id IS NOT NULL),
 CHECK(trim(sku_code)<>''),
 CHECK(CASE WHEN json_valid(specifications) THEN json_type(specifications)='object' ELSE 0 END)
) STRICT;
CREATE INDEX futurebook__skus_product_status_idx ON futurebook__skus (product_id, publication_status);
CREATE TABLE futurebook__source_documents (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 document_kind TEXT NOT NULL,
 file_name TEXT NOT NULL,
 document_date TEXT CHECK(document_date IS NULL OR (length(document_date)=10 AND document_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(document_date,1,4)<>'0000' AND coalesce(date(document_date,'+0 days')=document_date,0))),
 sha256 TEXT,
 verification_status TEXT NOT NULL DEFAULT 'pending',
 verified_at TEXT,
 notes TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 UNIQUE (sha256),
 CHECK(verification_status<>'verified' OR verified_at IS NOT NULL),
 CHECK(document_kind IN ('hs_sv_quote','vpp_net')),
 CHECK(trim(file_name)<>''),
 CHECK(sha256 IS NULL OR (length(sha256)=64 AND sha256 NOT GLOB '*[^a-f0-9]*')),
 CHECK(verification_status IN ('pending','verified','rejected'))
) STRICT;
CREATE TABLE futurebook__staging_access_requests (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 auth_subject TEXT NOT NULL,
 requested_role TEXT NOT NULL DEFAULT 'customer',
 customer_id TEXT NOT NULL CHECK(length(customer_id)=36 AND substr(customer_id,9,1)='-' AND substr(customer_id,14,1)='-' AND substr(customer_id,19,1)='-' AND substr(customer_id,24,1)='-' AND replace(customer_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(customer_id,'-',''))=32),
 request_reason TEXT NOT NULL,
 requested_by TEXT NOT NULL,
 requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 status TEXT NOT NULL DEFAULT 'pending',
 approved_by TEXT,
 approved_at TEXT,
 activated_at TEXT,
 grant_expires_at TEXT,
 revoked_by TEXT,
 revoked_at TEXT,
 FOREIGN KEY (customer_id) REFERENCES futurebook__customers(id) ON DELETE RESTRICT,
 PRIMARY KEY (id),
 CHECK(trim(auth_subject)<>''),
 CHECK(approved_by IS NULL OR approved_by<>requested_by),
 CHECK(status NOT IN ('approved','active','revoked') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
 CHECK(status NOT IN ('active','revoked') OR (activated_at IS NOT NULL AND grant_expires_at IS NOT NULL)),
 CHECK(status<>'revoked' OR (revoked_by IS NOT NULL AND revoked_at IS NOT NULL)),
 CHECK(trim(request_reason)<>''),
 CHECK(trim(requested_by)<>''),
 CHECK(requested_role='customer'),
 CHECK(status IN ('pending','approved','active','revoked','rejected'))
) STRICT;
CREATE UNIQUE INDEX futurebook__staging_access_one_open_request_per_subject_uidx ON futurebook__staging_access_requests (auth_subject) WHERE status IN ('pending','approved','active');
CREATE TABLE futurebook__user_access (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(id,'-',''))=32),
 auth_subject TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'customer',
 customer_id TEXT CHECK(length(customer_id)=36 AND substr(customer_id,9,1)='-' AND substr(customer_id,14,1)='-' AND substr(customer_id,19,1)='-' AND substr(customer_id,24,1)='-' AND replace(customer_id,'-','') NOT GLOB '*[^0-9a-f]*' AND length(replace(customer_id,'-',''))=32),
 is_active INTEGER NOT NULL DEFAULT 0 CHECK(is_active IN (0,1)),
 granted_by TEXT,
 granted_at TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 expires_at TEXT,
 UNIQUE (auth_subject),
 FOREIGN KEY (customer_id) REFERENCES futurebook__customers(id) ON DELETE RESTRICT,
 PRIMARY KEY (id),
 CHECK(is_active=0 OR (granted_by IS NOT NULL AND trim(granted_by)<>'' AND granted_at IS NOT NULL)),
 CHECK((role='customer' AND customer_id IS NOT NULL) OR (role IN ('admin','sales') AND customer_id IS NULL)),
 CHECK(trim(auth_subject)<>''),
 CHECK(role IN ('admin','sales','customer'))
) STRICT;
CREATE INDEX futurebook__user_access_customer_idx ON futurebook__user_access (customer_id);
CREATE INDEX futurebook__user_access_role_active_idx ON futurebook__user_access (role, is_active);
