-- DB02 slice 09: eleven CMS, visual media, PDF catalogue and viewer settings tables.
-- No media bytes or token/credentials; R2 key/UUID lexical and timezone parity require writer validation before cutover.
CREATE TABLE fbmn_catalog_private__cms_banner_settings (
 entry_id TEXT NOT NULL CHECK(length(entry_id)=36 AND substr(entry_id,9,1)='-' AND substr(entry_id,14,1)='-' AND substr(entry_id,19,1)='-' AND substr(entry_id,24,1)='-' AND length(replace(entry_id,'-',''))=32 AND replace(entry_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 autoplay INTEGER NOT NULL DEFAULT 1 CHECK(autoplay IN (0,1)),
 effect TEXT NOT NULL DEFAULT 'fade-slide',
 interval_ms INTEGER NOT NULL DEFAULT 7000,
 duration_ms INTEGER NOT NULL DEFAULT 480,
 slide_order TEXT NOT NULL DEFAULT '[1,2,3,4,5]' CHECK(CASE WHEN json_valid(slide_order) THEN json_type(slide_order)='array' ELSE 0 END),
 FOREIGN KEY (entry_id) REFERENCES fbmn_catalog_private__cms_entries(id) ON DELETE RESTRICT,
 PRIMARY KEY (entry_id),
 CHECK(interval_ms BETWEEN 3000 AND 15000),
 CHECK(duration_ms BETWEEN 300 AND 800),
 CHECK(effect IN ('fade','slide','fade-slide')),
 CHECK(CASE WHEN json_valid(slide_order) THEN json_type(slide_order)='array' AND json_array_length(slide_order)=5 ELSE 0 END)
) STRICT;
CREATE TABLE fbmn_catalog_private__cms_banner_slide_media (
 entry_id TEXT NOT NULL CHECK(length(entry_id)=36 AND substr(entry_id,9,1)='-' AND substr(entry_id,14,1)='-' AND substr(entry_id,19,1)='-' AND substr(entry_id,24,1)='-' AND length(replace(entry_id,'-',''))=32 AND replace(entry_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 slide_no INTEGER NOT NULL,
 device TEXT NOT NULL,
 r2_key TEXT NOT NULL,
 width INTEGER NOT NULL,
 height INTEGER NOT NULL,
 file_sha256 TEXT NOT NULL,
 uploaded_by TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (entry_id) REFERENCES fbmn_catalog_private__cms_entries(id) ON DELETE RESTRICT,
 PRIMARY KEY (entry_id, slide_no, device),
 UNIQUE (r2_key),
 CHECK(device IN ('desktop','mobile')),
 CHECK(length(file_sha256)=64 AND file_sha256 NOT GLOB '*[^0-9a-f]*'),
 CHECK(height BETWEEN 64 AND 6000),
 CHECK(slide_no BETWEEN 2 AND 5),
 CHECK(width BETWEEN 64 AND 6000),
 CHECK(r2_key LIKE 'cms/%/public_web/%/%.webp')
) STRICT;
CREATE INDEX fbmn_catalog_private__cms_banner_slide_entry_idx ON fbmn_catalog_private__cms_banner_slide_media (entry_id, slide_no);
CREATE TABLE fbmn_catalog_private__cms_entries (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 kind TEXT NOT NULL,
 slug TEXT NOT NULL,
 title TEXT NOT NULL,
 summary TEXT NOT NULL DEFAULT '',
 paragraphs TEXT NOT NULL DEFAULT '[]' CHECK(CASE WHEN json_valid(paragraphs) THEN json_type(paragraphs)='array' ELSE 0 END),
 cta_url TEXT,
 channel_targets TEXT NOT NULL DEFAULT '[]' CHECK(CASE WHEN json_valid(channel_targets) THEN json_type(channel_targets)='array' ELSE 0 END),
 sort_order INTEGER NOT NULL DEFAULT 0,
 starts_at TEXT,
 ends_at TEXT,
 source_ref TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'draft',
 verified_at TEXT,
 verified_by TEXT,
 approved_at TEXT,
 approved_by TEXT,
 published_at TEXT,
 withdrawn_at TEXT,
 revision INTEGER NOT NULL DEFAULT 1,
 created_by TEXT NOT NULL,
 updated_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 placements TEXT NOT NULL DEFAULT '{}' CHECK(placements IS NULL OR json_valid(placements)),
 popup_delay_seconds INTEGER NOT NULL DEFAULT 3,
 popup_cooldown_minutes INTEGER NOT NULL DEFAULT 1440,
 popup_max_per_session INTEGER NOT NULL DEFAULT 1,
 UNIQUE (kind, slug),
 PRIMARY KEY (id),
 CHECK(CASE WHEN json_valid(channel_targets) THEN json_type(channel_targets)='array' AND json_array_length(channel_targets)<=3 ELSE 0 END),
 CHECK(CASE WHEN json_valid(paragraphs) THEN json_type(paragraphs)='array' AND json_array_length(paragraphs)<=30 ELSE 0 END),
 CHECK(starts_at IS NULL OR ends_at IS NULL OR julianday(ends_at)>=julianday(starts_at)),
 CHECK(status<>'published' OR (source_ref<>'' AND json_array_length(channel_targets)>0 AND verified_at IS NOT NULL AND approved_at IS NOT NULL AND published_at IS NOT NULL AND approved_by IS NOT NULL)),
 CHECK(kind NOT IN ('article','promotion') OR json_array_length(paragraphs)>0),
 CHECK(cta_url IS NULL OR length(cta_url)<=500),
 CHECK(kind IN ('banner','popup','article','promotion')),
 CHECK(CASE WHEN json_valid(placements) THEN json_type(placements)='object' ELSE 0 END),
 CHECK(popup_cooldown_minutes BETWEEN 0 AND 43200),
 CHECK(popup_delay_seconds BETWEEN 0 AND 120),
 CHECK(popup_max_per_session BETWEEN 1 AND 20),
 CHECK(revision>0),
 CHECK(length(slug)<=100 AND length(slug)>0 AND slug NOT GLOB '*[^a-z0-9-]*' AND substr(slug,1,1) GLOB '[a-z0-9]' AND substr(slug,-1) GLOB '[a-z0-9]' AND instr(slug,'--')=0),
 CHECK(sort_order BETWEEN 0 AND 10000),
 CHECK(length(source_ref)<=500),
 CHECK(status IN ('draft','published','hidden')),
 CHECK(length(summary)<=400),
 CHECK(length(trim(title)) BETWEEN 2 AND 160)
) STRICT;
CREATE INDEX fbmn_catalog_private__cms_entries_kind_status_idx ON fbmn_catalog_private__cms_entries (kind, status, sort_order, created_at DESC);
CREATE TABLE fbmn_catalog_private__cms_entry_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 entry_id TEXT NOT NULL CHECK(length(entry_id)=36 AND substr(entry_id,9,1)='-' AND substr(entry_id,14,1)='-' AND substr(entry_id,19,1)='-' AND substr(entry_id,24,1)='-' AND length(replace(entry_id,'-',''))=32 AND replace(entry_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 actor_subject TEXT NOT NULL,
 action TEXT NOT NULL,
 before_data TEXT CHECK(before_data IS NULL OR json_valid(before_data)),
 after_data TEXT NOT NULL CHECK(after_data IS NULL OR json_valid(after_data)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (entry_id) REFERENCES fbmn_catalog_private__cms_entries(id) ON DELETE RESTRICT,
 CHECK(action IN ('create','update','publish','hide','media_upload','banner_slide_upload','banner_slide_settings','banner_slide_remove'))
) STRICT;
CREATE INDEX fbmn_catalog_private__cms_entry_audit_lookup_idx ON fbmn_catalog_private__cms_entry_audit (entry_id, created_at DESC);
CREATE TABLE fbmn_catalog_private__cms_entry_media (
 entry_id TEXT NOT NULL CHECK(length(entry_id)=36 AND substr(entry_id,9,1)='-' AND substr(entry_id,14,1)='-' AND substr(entry_id,19,1)='-' AND substr(entry_id,24,1)='-' AND length(replace(entry_id,'-',''))=32 AND replace(entry_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 channel TEXT NOT NULL,
 device TEXT NOT NULL,
 r2_key TEXT NOT NULL,
 mime_type TEXT NOT NULL DEFAULT 'image/webp',
 width INTEGER NOT NULL,
 height INTEGER NOT NULL,
 file_sha256 TEXT NOT NULL,
 uploaded_by TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (entry_id) REFERENCES fbmn_catalog_private__cms_entries(id) ON DELETE RESTRICT,
 PRIMARY KEY (entry_id, channel, device),
 UNIQUE (r2_key),
 CHECK(channel IN ('public_web','dealer_app','consumer_app')),
 CHECK(device IN ('desktop','mobile')),
 CHECK(length(file_sha256)=64 AND file_sha256 NOT GLOB '*[^0-9a-f]*'),
 CHECK(height BETWEEN 64 AND 6000),
 CHECK(mime_type='image/webp'),
 CHECK(width BETWEEN 64 AND 6000),
 CHECK(r2_key LIKE 'cms/%/%/%/%.webp')
) STRICT;
CREATE INDEX fbmn_catalog_private__cms_entry_media_owner_idx ON fbmn_catalog_private__cms_entry_media (entry_id, channel, device);
CREATE TABLE fbmn_catalog_private__website_catalogue_assets (
 id TEXT NOT NULL CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 book_id TEXT NOT NULL CHECK(length(book_id)=36 AND substr(book_id,9,1)='-' AND substr(book_id,14,1)='-' AND substr(book_id,19,1)='-' AND substr(book_id,24,1)='-' AND length(replace(book_id,'-',''))=32 AND replace(book_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 kind TEXT NOT NULL,
 sort_order INTEGER NOT NULL DEFAULT 0,
 r2_key TEXT NOT NULL,
 mime_type TEXT NOT NULL DEFAULT 'image/webp',
 byte_size INTEGER NOT NULL,
 width INTEGER NOT NULL,
 height INTEGER NOT NULL,
 file_sha256 TEXT NOT NULL,
 uploaded_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (book_id) REFERENCES fbmn_catalog_private__website_catalogue_books(id) ON DELETE RESTRICT,
 PRIMARY KEY (id),
 UNIQUE (r2_key),
 CHECK(byte_size BETWEEN 100 AND 5242880),
 CHECK(length(file_sha256)=64 AND file_sha256 NOT GLOB '*[^0-9a-f]*'),
 CHECK(height BETWEEN 64 AND 6000),
 CHECK(kind IN ('page','cover','background_desktop','background_mobile')),
 CHECK(mime_type='image/webp'),
 CHECK(sort_order BETWEEN 0 AND 1000000),
 CHECK(width BETWEEN 64 AND 6000),
 CHECK((kind='page' AND r2_key LIKE 'books/%/pages/%.webp') OR (kind='cover' AND r2_key LIKE 'books/%/covers/%.webp') OR (kind='background_desktop' AND r2_key LIKE 'backgrounds/desktop/%/%.webp') OR (kind='background_mobile' AND r2_key LIKE 'backgrounds/mobile/%/%.webp'))
) STRICT;
CREATE INDEX fbmn_catalog_private__website_catalogue_assets_book_idx ON fbmn_catalog_private__website_catalogue_assets (book_id, kind, sort_order, id);
CREATE UNIQUE INDEX fbmn_catalog_private__website_catalogue_singleton_asset ON fbmn_catalog_private__website_catalogue_assets (book_id, kind) WHERE kind <> 'page';
CREATE TABLE fbmn_catalog_private__website_catalogue_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 book_id TEXT NOT NULL CHECK(length(book_id)=36 AND substr(book_id,9,1)='-' AND substr(book_id,14,1)='-' AND substr(book_id,19,1)='-' AND substr(book_id,24,1)='-' AND length(replace(book_id,'-',''))=32 AND replace(book_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 revision INTEGER NOT NULL,
 actor_subject TEXT NOT NULL,
 operation TEXT NOT NULL,
 before_data TEXT NOT NULL CHECK(before_data IS NULL OR json_valid(before_data)),
 after_data TEXT NOT NULL CHECK(after_data IS NULL OR json_valid(after_data)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (book_id) REFERENCES fbmn_catalog_private__website_catalogue_books(id) ON DELETE RESTRICT,
 CHECK(operation IN ('create','save','upload','reorder','remove','ready','hide'))
) STRICT;
CREATE TABLE fbmn_catalog_private__website_catalogue_books (
 id TEXT NOT NULL CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 title TEXT NOT NULL,
 edition TEXT NOT NULL DEFAULT '',
 state TEXT NOT NULL DEFAULT 'draft',
 revision INTEGER NOT NULL DEFAULT 1,
 created_by TEXT NOT NULL,
 updated_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 CHECK(length(edition)<=80 AND edition=trim(edition)),
 CHECK(revision>=1),
 CHECK(state IN ('draft','ready','hidden')),
 CHECK(length(title) BETWEEN 1 AND 120 AND title=trim(title))
) STRICT;
CREATE TABLE fbmn_catalog_private__website_catalogue_pdfs (
 book_id TEXT NOT NULL CHECK(length(book_id)=36 AND substr(book_id,9,1)='-' AND substr(book_id,14,1)='-' AND substr(book_id,19,1)='-' AND substr(book_id,24,1)='-' AND length(replace(book_id,'-',''))=32 AND replace(book_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 r2_key TEXT NOT NULL,
 byte_size INTEGER NOT NULL,
 file_sha256 TEXT NOT NULL,
 mime_type TEXT NOT NULL DEFAULT 'application/pdf',
 visible INTEGER NOT NULL DEFAULT 0 CHECK(visible IN (0,1)),
 download_enabled INTEGER NOT NULL DEFAULT 0 CHECK(download_enabled IN (0,1)),
 uploaded_by TEXT NOT NULL,
 uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (book_id) REFERENCES fbmn_catalog_private__website_catalogue_books(id) ON DELETE RESTRICT,
 PRIMARY KEY (book_id),
 UNIQUE (r2_key),
 CHECK(download_enabled=0 OR visible=1),
 CHECK(byte_size BETWEEN 100 AND 20971520),
 CHECK(length(file_sha256)=64 AND file_sha256 NOT GLOB '*[^0-9a-f]*'),
 CHECK(mime_type='application/pdf'),
 CHECK(r2_key LIKE 'books/%/pdf/%.pdf')
) STRICT;
CREATE TABLE fbmn_catalog_private__website_catalogue_viewer_settings (
 singleton INTEGER NOT NULL DEFAULT 1 CHECK(singleton IN (0,1)),
 flip_duration_ms INTEGER NOT NULL DEFAULT 950,
 sound_enabled INTEGER NOT NULL DEFAULT 0 CHECK(sound_enabled IN (0,1)),
 shadow_opacity TEXT NOT NULL DEFAULT 0.26,
 revision INTEGER NOT NULL DEFAULT 1,
 updated_by TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 sound_volume INTEGER NOT NULL DEFAULT 35,
 PRIMARY KEY (singleton),
 CHECK(flip_duration_ms BETWEEN 750 AND 1500 AND flip_duration_ms%50=0),
 CHECK(revision>=1),
 CHECK(length(shadow_opacity)=4 AND shadow_opacity GLOB '0.[0-9][0-9]' AND shadow_opacity BETWEEN '0.10' AND '0.50'),
 CHECK(singleton=1),
 CHECK(sound_volume BETWEEN 0 AND 100)
) STRICT;
CREATE TABLE fbmn_catalog_private__website_catalogue_viewer_settings_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 revision INTEGER NOT NULL,
 actor_subject TEXT NOT NULL,
 before_data TEXT NOT NULL CHECK(before_data IS NULL OR json_valid(before_data)),
 after_data TEXT NOT NULL CHECK(after_data IS NULL OR json_valid(after_data)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 CHECK(revision>=1)
) STRICT;
CREATE TRIGGER fbmn_cms_slide_order_insert BEFORE INSERT ON fbmn_catalog_private__cms_banner_settings
WHEN NOT (json_valid(NEW.slide_order) AND json_array_length(NEW.slide_order)=5 AND
 (SELECT count(DISTINCT value) FROM json_each(NEW.slide_order) WHERE type='integer' AND value BETWEEN 1 AND 5)=5)
BEGIN SELECT RAISE(ABORT,'invalid CMS banner slide order'); END;
CREATE TRIGGER fbmn_cms_arrays_insert BEFORE INSERT ON fbmn_catalog_private__cms_entries
WHEN NOT (json_valid(NEW.paragraphs) AND json_valid(NEW.channel_targets) AND
 NOT EXISTS(SELECT 1 FROM json_each(NEW.paragraphs) WHERE type NOT IN ('text','null')) AND
 NOT EXISTS(SELECT 1 FROM json_each(NEW.channel_targets) WHERE type<>'text' OR value NOT IN ('public_web','dealer_app','consumer_app')))
BEGIN SELECT RAISE(ABORT,'invalid CMS arrays'); END;
CREATE TRIGGER fbmn_cms_slide_order_update BEFORE UPDATE ON fbmn_catalog_private__cms_banner_settings
WHEN NOT (json_valid(NEW.slide_order) AND json_array_length(NEW.slide_order)=5 AND
 (SELECT count(DISTINCT value) FROM json_each(NEW.slide_order) WHERE type='integer' AND value BETWEEN 1 AND 5)=5)
BEGIN SELECT RAISE(ABORT,'invalid CMS banner slide order'); END;
CREATE TRIGGER fbmn_cms_arrays_update BEFORE UPDATE ON fbmn_catalog_private__cms_entries
WHEN NOT (json_valid(NEW.paragraphs) AND json_valid(NEW.channel_targets) AND
 NOT EXISTS(SELECT 1 FROM json_each(NEW.paragraphs) WHERE type NOT IN ('text','null')) AND
 NOT EXISTS(SELECT 1 FROM json_each(NEW.channel_targets) WHERE type<>'text' OR value NOT IN ('public_web','dealer_app','consumer_app')))
BEGIN SELECT RAISE(ABORT,'invalid CMS arrays'); END;
