-- DB02 slice 05: exact eight fbmn_public table column shapes, audited defaults and key/FK/unique contracts.
-- No public route switch; PG regex/time-zone behavior requires writer/read-model parity before use.
CREATE TABLE fbmn_public__articles (
 id TEXT NOT NULL,
 slug TEXT NOT NULL,
 title TEXT NOT NULL,
 summary TEXT NOT NULL,
 paragraphs TEXT NOT NULL,
 verified_at TEXT,
 approved_at TEXT,
 published_at TEXT NOT NULL,
 withdrawn_at TEXT,
 source_ref TEXT,
 internal_note TEXT,
 PRIMARY KEY (id),
 UNIQUE (slug),
 CHECK(length(id)>0 AND substr(id,1,1) GLOB '[A-Za-z0-9]' AND id NOT GLOB '*[^A-Za-z0-9_-]*' AND instr(id,char(0))=0),
 CHECK(length(slug)>0 AND substr(slug,1,1) GLOB '[a-z0-9]' AND substr(slug,-1) GLOB '[a-z0-9]' AND slug NOT GLOB '*[^a-z0-9-]*' AND instr(slug,'--')=0),
 CHECK(length(title) BETWEEN 1 AND 160),
 CHECK(length(summary) BETWEEN 1 AND 400),
 CHECK(CASE WHEN json_valid(paragraphs) THEN json_type(paragraphs)='array' AND json_array_length(paragraphs) BETWEEN 1 AND 30 ELSE 0 END)
) STRICT;
CREATE TABLE fbmn_public__categories (
 id TEXT NOT NULL,
 slug TEXT NOT NULL,
 name TEXT NOT NULL,
 product_group TEXT NOT NULL,
 sort_order INTEGER NOT NULL DEFAULT 0,
 verified_at TEXT,
 approved_at TEXT,
 published_at TEXT,
 withdrawn_at TEXT,
 source_ref TEXT,
 internal_note TEXT,
 PRIMARY KEY (id),
 UNIQUE (slug),
 CHECK(length(id)>0 AND substr(id,1,1) GLOB '[A-Za-z0-9]' AND id NOT GLOB '*[^A-Za-z0-9_-]*' AND instr(id,char(0))=0),
 CHECK(length(slug)>0 AND substr(slug,1,1) GLOB '[A-Za-z0-9]' AND slug NOT GLOB '*[^A-Za-z0-9_-]*' AND instr(slug,char(0))=0),
 CHECK(length(name) BETWEEN 1 AND 160),
 CHECK(product_group IN ('school_notebook','student_notebook','memo_book','stationery')),
 CHECK(withdrawn_at IS NULL OR published_at IS NOT NULL)
) STRICT;
CREATE TABLE fbmn_public__company (
 singleton INTEGER NOT NULL DEFAULT 1,
 legal_name TEXT,
 address TEXT,
 phone TEXT,
 email TEXT,
 hours TEXT,
 verified_at TEXT,
 approved_at TEXT,
 published_at TEXT,
 withdrawn_at TEXT,
 source_ref TEXT,
 internal_note TEXT,
 PRIMARY KEY (singleton),
 CHECK(singleton=1),
 CHECK((legal_name IS NOT NULL)+(address IS NOT NULL)+(phone IS NOT NULL)+(email IS NOT NULL)+(hours IS NOT NULL)>=1)
) STRICT;
CREATE TABLE fbmn_public__dealer_information (
 singleton INTEGER NOT NULL DEFAULT 1,
 title TEXT NOT NULL,
 paragraphs TEXT NOT NULL,
 contact_instructions TEXT NOT NULL,
 verified_at TEXT,
 approved_at TEXT,
 published_at TEXT,
 withdrawn_at TEXT,
 source_ref TEXT,
 internal_note TEXT,
 PRIMARY KEY (singleton),
 CHECK(singleton=1),
 CHECK(length(title) BETWEEN 1 AND 160),
 CHECK(length(contact_instructions) BETWEEN 1 AND 800),
 CHECK(CASE WHEN json_valid(paragraphs) THEN json_type(paragraphs)='array' AND json_array_length(paragraphs) BETWEEN 1 AND 25 ELSE 0 END)
) STRICT;
CREATE TABLE fbmn_public__media (
 id TEXT NOT NULL,
 product_id TEXT NOT NULL,
 r2_key TEXT NOT NULL,
 alt TEXT NOT NULL,
 position INTEGER NOT NULL,
 verified_at TEXT,
 approved_at TEXT,
 published_at TEXT,
 withdrawn_at TEXT,
 source_ref TEXT,
 internal_note TEXT,
 PRIMARY KEY (id),
 FOREIGN KEY (product_id) REFERENCES fbmn_public__products(id),
 UNIQUE (product_id, "position"),
 UNIQUE (r2_key),
 CHECK(length(id)>0 AND substr(id,1,1) GLOB '[A-Za-z0-9]' AND id NOT GLOB '*[^A-Za-z0-9_-]*' AND instr(id,char(0))=0),
 CHECK(length(alt) BETWEEN 1 AND 240),
 CHECK(position>=0),
 CHECK(length(r2_key) BETWEEN 20 AND 500 AND substr(r2_key,1,9)='products/' AND r2_key NOT GLOB '*[^A-Za-z0-9_./-]*' AND instr(r2_key,'..')=0 AND instr(r2_key,'//')=0 AND instr(substr(r2_key,10),'/')>1 AND (r2_key LIKE '%.webp' OR r2_key LIKE '%.png' OR r2_key LIKE '%.jpg' OR r2_key LIKE '%.jpeg' OR r2_key LIKE '%.avif'))
) STRICT;
CREATE TABLE fbmn_public__products (
 id TEXT NOT NULL,
 category_id TEXT NOT NULL,
 slug TEXT NOT NULL,
 name TEXT NOT NULL,
 description TEXT,
 public_price_mode TEXT NOT NULL DEFAULT 'contact',
 verified_at TEXT,
 approved_at TEXT,
 published_at TEXT,
 withdrawn_at TEXT,
 source_ref TEXT,
 internal_note TEXT,
 FOREIGN KEY (category_id) REFERENCES fbmn_public__categories(id),
 PRIMARY KEY (id),
 UNIQUE (slug),
 CHECK(length(id)>0 AND substr(id,1,1) GLOB '[A-Za-z0-9]' AND id NOT GLOB '*[^A-Za-z0-9_-]*' AND instr(id,char(0))=0),
 CHECK(length(slug)>0 AND substr(slug,1,1) GLOB '[A-Za-z0-9]' AND slug NOT GLOB '*[^A-Za-z0-9_-]*' AND instr(slug,char(0))=0),
 CHECK(length(name) BETWEEN 1 AND 160),
 CHECK(public_price_mode IN ('contact','retail')),
 CHECK(withdrawn_at IS NULL OR published_at IS NOT NULL)
) STRICT;
CREATE TABLE fbmn_public__promotions (
 id TEXT NOT NULL,
 slug TEXT NOT NULL,
 title TEXT NOT NULL,
 summary TEXT NOT NULL,
 detail TEXT NOT NULL,
 starts_at TEXT NOT NULL,
 ends_at TEXT NOT NULL,
 verified_at TEXT,
 approved_at TEXT,
 published_at TEXT NOT NULL,
 withdrawn_at TEXT,
 source_ref TEXT,
 internal_note TEXT,
 PRIMARY KEY (id),
 UNIQUE (slug),
 CHECK(length(id)>0 AND substr(id,1,1) GLOB '[A-Za-z0-9]' AND id NOT GLOB '*[^A-Za-z0-9_-]*' AND instr(id,char(0))=0),
 CHECK(length(slug)>0 AND substr(slug,1,1) GLOB '[a-z0-9]' AND substr(slug,-1) GLOB '[a-z0-9]' AND slug NOT GLOB '*[^a-z0-9-]*' AND instr(slug,'--')=0),
 CHECK(length(title) BETWEEN 1 AND 160),
 CHECK(length(summary) BETWEEN 1 AND 400),
 CHECK(length(detail) BETWEEN 1 AND 3000),
 CHECK(ends_at>=starts_at)
) STRICT;
CREATE TABLE fbmn_public__variants (
 id TEXT NOT NULL,
 product_id TEXT NOT NULL,
 sku TEXT NOT NULL,
 name TEXT NOT NULL,
 paper_size TEXT,
 page_count INTEGER,
 paper_weight_gsm TEXT,
 binding TEXT,
 cover_finish TEXT,
 sale_unit TEXT,
 units_per_pack INTEGER,
 units_per_carton INTEGER,
 retail_price_vnd INTEGER,
 retail_price_verified_at TEXT,
 retail_price_approved_at TEXT,
 verified_at TEXT,
 approved_at TEXT,
 published_at TEXT,
 withdrawn_at TEXT,
 source_ref TEXT,
 internal_note TEXT,
 retail_price_valid_from TEXT,
 retail_price_valid_until TEXT,
 PRIMARY KEY (id),
 FOREIGN KEY (product_id) REFERENCES fbmn_public__products(id),
 CHECK(length(id)>0 AND substr(id,1,1) GLOB '[A-Za-z0-9]' AND id NOT GLOB '*[^A-Za-z0-9_-]*' AND instr(id,char(0))=0),
 CHECK(length(sku)>0 AND substr(sku,1,1) GLOB '[A-Za-z0-9]' AND sku NOT GLOB '*[^A-Za-z0-9._/-]*'),
 CHECK(length(name) BETWEEN 1 AND 160),
 CHECK(page_count IS NULL OR page_count>0),
 CHECK(paper_weight_gsm IS NULL OR (paper_weight_gsm NOT GLOB '*[^0-9.]*' AND paper_weight_gsm NOT IN ('','.') AND (length(paper_weight_gsm)-length(replace(paper_weight_gsm,'.','')))<=1 AND CAST(paper_weight_gsm AS REAL)>0)),
 CHECK(units_per_pack IS NULL OR units_per_pack>0),
 CHECK(units_per_carton IS NULL OR units_per_carton>0),
 CHECK(units_per_pack IS NULL OR units_per_carton IS NULL OR units_per_carton>=units_per_pack),
 CHECK(retail_price_vnd IS NULL OR retail_price_vnd>=0),
 CHECK(retail_price_vnd IS NULL OR (retail_price_valid_from IS NOT NULL AND (retail_price_valid_until IS NULL OR retail_price_valid_until>=retail_price_valid_from))),
 CHECK(withdrawn_at IS NULL OR published_at IS NOT NULL),
 CHECK(retail_price_valid_from IS NULL OR (length(retail_price_valid_from)=10 AND retail_price_valid_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(retail_price_valid_from,1,4)<>'0000' AND coalesce(date(retail_price_valid_from,'+0 days')=retail_price_valid_from,0))),
 CHECK(retail_price_valid_until IS NULL OR (length(retail_price_valid_until)=10 AND retail_price_valid_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND substr(retail_price_valid_until,1,4)<>'0000' AND coalesce(date(retail_price_valid_until,'+0 days')=retail_price_valid_until,0)))
) STRICT;
CREATE UNIQUE INDEX fbmn_public__variants_sku_casefold_key ON fbmn_public__variants(upper(sku));
CREATE TRIGGER fbmn_public__articles_text_array_insert BEFORE INSERT ON fbmn_public__articles
WHEN EXISTS(SELECT 1 FROM json_each(NEW.paragraphs) WHERE type NOT IN ('text','null'))
BEGIN SELECT RAISE(ABORT,'invalid text array'); END;
CREATE TRIGGER fbmn_public__articles_text_array_update BEFORE UPDATE ON fbmn_public__articles
WHEN EXISTS(SELECT 1 FROM json_each(NEW.paragraphs) WHERE type NOT IN ('text','null'))
BEGIN SELECT RAISE(ABORT,'invalid text array'); END;
CREATE TRIGGER fbmn_public__dealer_information_text_array_insert BEFORE INSERT ON fbmn_public__dealer_information
WHEN EXISTS(SELECT 1 FROM json_each(NEW.paragraphs) WHERE type NOT IN ('text','null'))
BEGIN SELECT RAISE(ABORT,'invalid text array'); END;
CREATE TRIGGER fbmn_public__dealer_information_text_array_update BEFORE UPDATE ON fbmn_public__dealer_information
WHEN EXISTS(SELECT 1 FROM json_each(NEW.paragraphs) WHERE type NOT IN ('text','null'))
BEGIN SELECT RAISE(ABORT,'invalid text array'); END;
