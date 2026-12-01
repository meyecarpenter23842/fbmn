-- DB02 slice 08: private contact/outsourcing intake and chatbot settings (6 tables), no user data seeds.
-- Consent provenance, customer group/province whitelists, interest-array element/size and audit checks.
CREATE TABLE fbmn_catalog_private__contact_request_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 request_id TEXT NOT NULL CHECK(length(request_id)=36 AND substr(request_id,9,1)='-' AND substr(request_id,14,1)='-' AND substr(request_id,19,1)='-' AND substr(request_id,24,1)='-' AND length(replace(request_id,'-',''))=32 AND replace(request_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 operation TEXT NOT NULL,
 actor_subject TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 CHECK(operation IN ('handled','reopen','delete','expire'))
) STRICT;
CREATE TABLE fbmn_catalog_private__contact_requests (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 name TEXT NOT NULL,
 company TEXT NOT NULL,
 email TEXT NOT NULL,
 phone TEXT NOT NULL,
 province TEXT NOT NULL,
 customer_group TEXT NOT NULL,
 interests TEXT NOT NULL CHECK(CASE WHEN json_valid(interests) THEN json_type(interests)='array' ELSE 0 END),
 message TEXT NOT NULL,
 consent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 status TEXT NOT NULL DEFAULT 'new',
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_by TEXT,
 PRIMARY KEY (id),
 CHECK(email<>'' OR phone<>''),
 CHECK(length(company)<=150),
 CHECK(customer_group IN ('Nhà phân phối','Đại lý','Nhà sách','Cửa hàng văn phòng phẩm','Trường học','Doanh nghiệp','Nhà máy','Khác')),
 CHECK(length(email)<=254),
 CHECK(CASE WHEN json_valid(interests) THEN json_type(interests)='array' AND json_array_length(interests) BETWEEN 1 AND 8 ELSE 0 END),
 CHECK(length(message)<=2000),
 CHECK(length(name) BETWEEN 2 AND 100),
 CHECK(length(phone)<=30),
 CHECK(province IN ('01','04','08','11','12','14','15','19','20','22','24','25','31','33','37','38','40','42','44','46','48','51','52','56','66','68','75','79','80','82','86','91','92','96')),
 CHECK(status IN ('new','handled'))
) STRICT;
CREATE INDEX fbmn_catalog_private__contact_requests_email_time ON fbmn_catalog_private__contact_requests (email, created_at DESC);
CREATE INDEX fbmn_catalog_private__contact_requests_phone_time ON fbmn_catalog_private__contact_requests (phone, created_at DESC);
CREATE INDEX fbmn_catalog_private__contact_requests_recent ON fbmn_catalog_private__contact_requests (created_at DESC);
CREATE TABLE fbmn_catalog_private__outsourcing_request_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 request_id TEXT NOT NULL CHECK(length(request_id)=36 AND substr(request_id,9,1)='-' AND substr(request_id,14,1)='-' AND substr(request_id,19,1)='-' AND substr(request_id,24,1)='-' AND length(replace(request_id,'-',''))=32 AND replace(request_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 operation TEXT NOT NULL,
 actor_subject TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 CHECK(operation IN ('handled','reopen','delete','expire'))
) STRICT;
CREATE TABLE fbmn_catalog_private__outsourcing_requests (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 name TEXT NOT NULL,
 email TEXT NOT NULL,
 phone TEXT NOT NULL DEFAULT '',
 product_type TEXT NOT NULL,
 specifications TEXT NOT NULL DEFAULT '',
 quantity TEXT NOT NULL DEFAULT '',
 desired_date TEXT NOT NULL DEFAULT '',
 details TEXT NOT NULL,
 consent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 status TEXT NOT NULL DEFAULT 'new',
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_by TEXT,
 PRIMARY KEY (id),
 CHECK(length(desired_date)<=80),
 CHECK(length(details) BETWEEN 10 AND 2000),
 CHECK(length(email) BETWEEN 5 AND 254),
 CHECK(length(name) BETWEEN 2 AND 100),
 CHECK(length(phone)<=30),
 CHECK(length(product_type) BETWEEN 2 AND 80),
 CHECK(length(quantity)<=80),
 CHECK(length(specifications)<=600),
 CHECK(status IN ('new','handled'))
) STRICT;
CREATE INDEX fbmn_catalog_private__outsourcing_requests_email_time ON fbmn_catalog_private__outsourcing_requests (email, created_at DESC);
CREATE INDEX fbmn_catalog_private__outsourcing_requests_recent ON fbmn_catalog_private__outsourcing_requests (created_at DESC);
CREATE TABLE fbmn_catalog_private__website_chatbot_config (
 singleton INTEGER NOT NULL DEFAULT 1 CHECK(singleton IN (0,1)),
 config TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config)),
 revision INTEGER NOT NULL DEFAULT 1,
 updated_by TEXT NOT NULL DEFAULT 'migration',
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (singleton),
 CHECK(CASE WHEN json_valid(config) THEN json_type(config)='object' ELSE 0 END),
 CHECK(revision>=1),
 CHECK(singleton=1)
) STRICT;
CREATE TABLE fbmn_catalog_private__website_chatbot_config_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 revision INTEGER NOT NULL,
 actor_subject TEXT NOT NULL,
 before_data TEXT NOT NULL CHECK(json_valid(before_data)),
 after_data TEXT NOT NULL CHECK(json_valid(after_data)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE TRIGGER fbmn_contact_interest_insert BEFORE INSERT ON fbmn_catalog_private__contact_requests
WHEN NOT (json_valid(NEW.interests) AND json_array_length(NEW.interests) BETWEEN 1 AND 8 AND
 NOT EXISTS(SELECT 1 FROM json_each(NEW.interests) WHERE type<>'text' OR value NOT IN ('Tập vở học sinh','Tập sinh viên','Sổ tay / Notebook','Giấy in / giấy văn phòng','Giấy và tập vở khác','Văn phòng phẩm','Gia công theo yêu cầu','Khác')))
BEGIN SELECT RAISE(ABORT,'invalid contact interests'); END;
CREATE TRIGGER fbmn_contact_interest_update BEFORE UPDATE ON fbmn_catalog_private__contact_requests
WHEN NOT (json_valid(NEW.interests) AND json_array_length(NEW.interests) BETWEEN 1 AND 8 AND
 NOT EXISTS(SELECT 1 FROM json_each(NEW.interests) WHERE type<>'text' OR value NOT IN ('Tập vở học sinh','Tập sinh viên','Sổ tay / Notebook','Giấy in / giấy văn phòng','Giấy và tập vở khác','Văn phòng phẩm','Gia công theo yêu cầu','Khác')))
BEGIN SELECT RAISE(ABORT,'invalid contact interests'); END;
