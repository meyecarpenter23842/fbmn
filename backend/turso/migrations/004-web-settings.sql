-- DB02-04: Website settings and history. No seeds, no publication or private NET changes.
-- PostgreSQL text[] maps to JSON arrays; element types are checked again by repositories.
CREATE TABLE fbmn_catalog_private__web_home_layout (
 singleton INTEGER NOT NULL PRIMARY KEY DEFAULT 1 CHECK(singleton=1),
 category_ids TEXT NOT NULL DEFAULT '[]' CHECK(CASE WHEN json_valid(category_ids) THEN json_type(category_ids)='array' AND json_array_length(category_ids)<=6 ELSE 0 END),
 featured_skus TEXT NOT NULL DEFAULT '[]' CHECK(CASE WHEN json_valid(featured_skus) THEN json_type(featured_skus)='array' AND json_array_length(featured_skus)<=12 ELSE 0 END),
 category_limit INTEGER NOT NULL DEFAULT 6 CHECK(category_limit BETWEEN 1 AND 6),
 product_limit INTEGER NOT NULL DEFAULT 4 CHECK(product_limit BETWEEN 1 AND 12),
 section_order TEXT NOT NULL DEFAULT '["categories","products"]' CHECK(CASE WHEN json_valid(section_order) THEN json_type(section_order)='array' AND json_array_length(section_order)=2 AND ((json_extract(section_order,'$[0]')='categories' AND json_extract(section_order,'$[1]')='products') OR (json_extract(section_order,'$[0]')='products' AND json_extract(section_order,'$[1]')='categories')) ELSE 0 END),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
 updated_by TEXT NOT NULL DEFAULT 'migration',
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
-- Preserve text[] element types. JSON null is allowed for historical source arrays;
-- current API still rejects null/duplicate entries through validateHomeLayout.
CREATE TRIGGER fbmn_home_layout_arrays_insert BEFORE INSERT ON fbmn_catalog_private__web_home_layout
WHEN EXISTS(SELECT 1 FROM json_each(NEW.category_ids) WHERE type NOT IN ('text','null')) OR EXISTS(SELECT 1 FROM json_each(NEW.featured_skus) WHERE type NOT IN ('text','null'))
BEGIN SELECT RAISE(ABORT,'invalid text array'); END;
CREATE TRIGGER fbmn_home_layout_arrays_update BEFORE UPDATE OF category_ids,featured_skus ON fbmn_catalog_private__web_home_layout
WHEN EXISTS(SELECT 1 FROM json_each(NEW.category_ids) WHERE type NOT IN ('text','null')) OR EXISTS(SELECT 1 FROM json_each(NEW.featured_skus) WHERE type NOT IN ('text','null'))
BEGIN SELECT RAISE(ABORT,'invalid text array'); END;
CREATE TABLE fbmn_catalog_private__web_home_layout_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 revision INTEGER NOT NULL CHECK(revision BETWEEN -2147483648 AND 2147483647),
 actor_subject TEXT NOT NULL,
 operation TEXT NOT NULL CHECK(operation IN ('save','reset')),
 before_data TEXT NOT NULL CHECK(json_valid(before_data)),
 after_data TEXT NOT NULL CHECK(json_valid(after_data)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE TABLE fbmn_catalog_private__web_category_display (
 category_id TEXT NOT NULL PRIMARY KEY CHECK(category_id='p5-uncategorized' OR (length(category_id)=39 AND substr(category_id,1,3)='p5-' AND substr(category_id,4) NOT GLOB '*[^0-9a-f-]*' AND instr(category_id,char(0))=0)),
 mode TEXT NOT NULL DEFAULT 'family' CHECK(mode IN ('family','sku')),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
 updated_by TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE TABLE fbmn_catalog_private__web_category_display_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 category_id TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision BETWEEN -2147483648 AND 2147483647),
 actor_subject TEXT NOT NULL,
 before_data TEXT NOT NULL CHECK(json_valid(before_data)),
 after_data TEXT NOT NULL CHECK(json_valid(after_data)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE TABLE fbmn_catalog_private__web_seo_settings (
 kind TEXT NOT NULL CHECK(kind IN ('product','category','article','promotion')),
 slug TEXT NOT NULL CHECK(length(slug) BETWEEN 1 AND 100 AND substr(slug,1,1) GLOB '[a-z0-9]' AND slug NOT GLOB '*[^a-z0-9-]*' AND instr(slug,char(0))=0),
 mode TEXT NOT NULL DEFAULT 'auto' CHECK(mode IN ('auto','custom','noindex')),
 seo_title TEXT NOT NULL DEFAULT '' CHECK(length(seo_title)<=180 AND seo_title NOT GLOB '*[<>]*' AND instr(seo_title,char(0))=0),
 meta_description TEXT NOT NULL DEFAULT '' CHECK(length(meta_description)<=400 AND meta_description NOT GLOB '*[<>]*' AND instr(meta_description,char(0))=0),
 og_image_path TEXT CHECK(og_image_path IS NULL OR (length(og_image_path)=57 AND substr(og_image_path,1,21)='/api/catalogue-image/' AND substr(og_image_path,22) NOT GLOB '*[^0-9a-f-]*' AND instr(og_image_path,char(0))=0)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
 updated_by TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY(kind,slug)
) STRICT;
CREATE TABLE fbmn_catalog_private__web_seo_settings_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 kind TEXT NOT NULL,
 slug TEXT NOT NULL,
 actor_subject TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision BETWEEN -2147483648 AND 2147483647),
 before_data TEXT CHECK(before_data IS NULL OR json_valid(before_data)),
 after_data TEXT NOT NULL CHECK(json_valid(after_data)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
