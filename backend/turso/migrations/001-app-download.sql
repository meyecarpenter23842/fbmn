-- DB02-01: manually ported from live production metadata and 20261114 migration.
-- No seeds: migrate settings and audit rows from verified source first.
-- Apply only to an isolated empty schema after Owner-approved migration.
CREATE TABLE fbmn_catalog_private__web_app_download_settings (
 singleton INTEGER NOT NULL PRIMARY KEY DEFAULT 1 CHECK (singleton=1),
 popup_enabled INTEGER NOT NULL DEFAULT 1 CHECK (popup_enabled IN (0,1)),
 button_enabled INTEGER NOT NULL DEFAULT 1 CHECK (button_enabled IN (0,1)),
 first_delay_ms INTEGER NOT NULL DEFAULT 1400 CHECK (first_delay_ms BETWEEN 500 AND 15000),
 cooldown_minutes INTEGER NOT NULL DEFAULT 120 CHECK (cooldown_minutes BETWEEN 30 AND 1440),
 title TEXT NOT NULL DEFAULT 'Ứng dụng Futurebook' CHECK (length(title) BETWEEN 1 AND 80),
 message TEXT NOT NULL DEFAULT 'Ứng dụng chưa phát hành. Đường dẫn tải sẽ cập nhật khi có bản chính thức.' CHECK (length(message) BETWEEN 1 AND 240),
 ios_url TEXT CHECK (ios_url IS NULL OR (length(ios_url)<=500 AND substr(ios_url,1,length('https://apps.apple.com/'))='https://apps.apple.com/')),
 android_url TEXT CHECK (android_url IS NULL OR (length(android_url)<=500 AND substr(android_url,1,length('https://play.google.com/store/apps/details'))='https://play.google.com/store/apps/details')),
 revision INTEGER NOT NULL DEFAULT 1 CHECK (revision>=1 AND revision<=9007199254740991),
 updated_by TEXT NOT NULL DEFAULT 'migration',
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE TABLE fbmn_catalog_private__web_app_download_settings_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 revision INTEGER NOT NULL CHECK (revision>=1 AND revision<=9007199254740991),
 actor_subject TEXT NOT NULL,
 operation TEXT NOT NULL CHECK (operation IN ('save','reset')),
 before_data TEXT NOT NULL CHECK (json_valid(before_data)),
 after_data TEXT NOT NULL CHECK (json_valid(after_data)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
