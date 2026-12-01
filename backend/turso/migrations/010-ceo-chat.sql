-- DB02 slice 10: 14 CEO/ads/OAuth/push/mail/chat business tables only.
-- No Neon Auth password/session/JWKS tables. Ciphertexts remain encrypted opaque TEXT.
-- Legacy Postgres GIN chat search translated to FTS5, whose tokenizer parity must be tested.
CREATE TABLE fbmn_catalog_private__ceo_ads_approvals (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 approval_hash TEXT NOT NULL,
 owner_subject TEXT NOT NULL,
 action TEXT NOT NULL,
 draft_id TEXT CHECK(length(draft_id)=36 AND substr(draft_id,9,1)='-' AND substr(draft_id,14,1)='-' AND substr(draft_id,19,1)='-' AND substr(draft_id,24,1)='-' AND length(replace(draft_id,'-',''))=32 AND replace(draft_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 customer_id TEXT NOT NULL,
 currency TEXT NOT NULL,
 preview TEXT NOT NULL CHECK(preview IS NULL OR json_valid(preview)),
 result TEXT CHECK(result IS NULL OR json_valid(result)),
 status TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 UNIQUE (approval_hash),
 PRIMARY KEY (id),
 CHECK(action IN ('create_paused','status','budget')),
 CHECK(length(approval_hash)=64),
 CHECK(length(currency)=3 AND currency NOT GLOB '*[^A-Z]*'),
 CHECK(length(customer_id)=10 AND customer_id NOT GLOB '*[^0-9]*'),
 CHECK(status IN ('in_flight','verified','failed','unknown'))
) STRICT;
CREATE UNIQUE INDEX fbmn_catalog_private__ceo_ads_approvals_one_create_per_draft ON fbmn_catalog_private__ceo_ads_approvals (owner_subject, draft_id) WHERE action = 'create_paused';
CREATE INDEX fbmn_catalog_private__ceo_ads_approvals_owner_idx ON fbmn_catalog_private__ceo_ads_approvals (owner_subject, created_at DESC);
CREATE TABLE fbmn_catalog_private__ceo_ads_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 actor_subject TEXT NOT NULL,
 owner_subject TEXT NOT NULL,
 action TEXT NOT NULL,
 customer_id TEXT,
 details TEXT NOT NULL DEFAULT '{}' CHECK(details IS NULL OR json_valid(details)),
 google_request_id TEXT,
 status TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE INDEX fbmn_catalog_private__ceo_ads_audit_owner_idx ON fbmn_catalog_private__ceo_ads_audit (owner_subject, created_at DESC);
CREATE TABLE fbmn_catalog_private__ceo_ads_connections (
 owner_subject TEXT NOT NULL,
 ciphertext TEXT NOT NULL,
 customer_id TEXT,
 login_customer_id TEXT,
 currency TEXT,
 time_zone TEXT,
 customer_name TEXT,
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (owner_subject),
 CHECK(currency IS NULL OR (length(currency)=3 AND currency NOT GLOB '*[^A-Z]*')),
 CHECK(customer_id IS NULL OR (length(customer_id)=10 AND customer_id NOT GLOB '*[^0-9]*')),
 CHECK(login_customer_id IS NULL OR (length(login_customer_id)=10 AND login_customer_id NOT GLOB '*[^0-9]*'))
) STRICT;
CREATE TABLE fbmn_catalog_private__ceo_ads_drafts (
 id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-'||substr('89ab',abs(random()%4)+1,1)||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))) CHECK(length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*'),
 owner_subject TEXT NOT NULL,
 actor_subject TEXT NOT NULL,
 kind TEXT NOT NULL,
 name TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(payload IS NULL OR json_valid(payload)),
 revision INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (id),
 CHECK(kind IN ('keyword_set','campaign')),
 CHECK(length(name) BETWEEN 3 AND 100)
) STRICT;
CREATE INDEX fbmn_catalog_private__ceo_ads_drafts_owner_idx ON fbmn_catalog_private__ceo_ads_drafts (owner_subject, updated_at DESC);
CREATE TABLE fbmn_catalog_private__ceo_gsc_oauth_grants (
 owner_subject TEXT NOT NULL,
 ciphertext TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (owner_subject),
 CHECK(length(ciphertext) BETWEEN 40 AND 15000 AND substr(ciphertext,1,3)='v1.'),
 CHECK(length(owner_subject) BETWEEN 1 AND 200)
) STRICT;
CREATE TABLE fbmn_catalog_private__ceo_inbox_reads (
 owner_subject TEXT NOT NULL,
 kind TEXT NOT NULL,
 ref TEXT NOT NULL,
 read_through TEXT NOT NULL,
 PRIMARY KEY (owner_subject, kind, ref),
 CHECK(kind IN ('chat','mail')),
 CHECK(length(owner_subject) BETWEEN 1 AND 200),
 CHECK(length(ref) BETWEEN 30 AND 40)
) STRICT;
CREATE TABLE fbmn_catalog_private__ceo_mail_catalog (
 ref TEXT NOT NULL,
 occurred_at TEXT NOT NULL,
 notice_eligible INTEGER NOT NULL DEFAULT 0 CHECK(notice_eligible IN (0,1)),
 indexed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (ref),
 CHECK(length(ref)=36 AND substr(ref,9,1)='-' AND substr(ref,14,1)='-' AND substr(ref,19,1)='-' AND substr(ref,24,1)='-' AND replace(lower(ref),'-','') NOT GLOB '*[^0-9a-f]*' AND substr(lower(ref),15,1) IN ('1','2','3','4','5','6','7','8') AND substr(lower(ref),20,1) IN ('8','9','a','b'))
) STRICT;
CREATE INDEX fbmn_catalog_private__ceo_mail_catalog_notice_idx ON fbmn_catalog_private__ceo_mail_catalog (occurred_at DESC) WHERE notice_eligible=1;
CREATE TABLE fbmn_catalog_private__ceo_mail_scan (
 id INTEGER NOT NULL,
 cutover_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 scanned_at TEXT,
 scan_cursor TEXT,
 PRIMARY KEY (id),
 CHECK(id=1),
 CHECK(scan_cursor IS NULL OR (length(scan_cursor)=36 AND substr(scan_cursor,9,1)='-' AND substr(scan_cursor,14,1)='-' AND substr(scan_cursor,19,1)='-' AND substr(scan_cursor,24,1)='-' AND replace(lower(scan_cursor),'-','') NOT GLOB '*[^0-9a-f]*' AND substr(lower(scan_cursor),15,1) IN ('1','2','3','4','5','6','7','8') AND substr(lower(scan_cursor),20,1) IN ('8','9','a','b')))
) STRICT;
CREATE TABLE fbmn_catalog_private__ceo_push_delivery_receipts (
 event_key TEXT NOT NULL,
 endpoint TEXT NOT NULL,
 delivered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (endpoint) REFERENCES fbmn_catalog_private__ceo_push_subscriptions(endpoint) ON DELETE CASCADE,
 FOREIGN KEY (event_key) REFERENCES fbmn_catalog_private__ceo_push_events(event_key) ON DELETE CASCADE,
 PRIMARY KEY (event_key, endpoint)
) STRICT;
CREATE TABLE fbmn_catalog_private__ceo_push_events (
 event_key TEXT NOT NULL,
 kind TEXT NOT NULL,
 ref TEXT NOT NULL,
 occurred_at TEXT NOT NULL,
 claimed_until TEXT,
 attempts INTEGER NOT NULL DEFAULT 0,
 delivered_at TEXT,
 PRIMARY KEY (event_key),
 CHECK(attempts BETWEEN 0 AND 5),
 CHECK(length(event_key) BETWEEN 6 AND 100),
 CHECK(kind IN ('chat','contact','outsourcing','mail')),
 CHECK(length(ref) BETWEEN 30 AND 40)
) STRICT;
CREATE INDEX fbmn_catalog_private__ceo_push_events_ready ON fbmn_catalog_private__ceo_push_events (occurred_at) WHERE delivered_at IS NULL;
CREATE TABLE fbmn_catalog_private__ceo_push_subscriptions (
 endpoint TEXT NOT NULL,
 owner_subject TEXT NOT NULL,
 p256dh TEXT NOT NULL,
 auth TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 last_test_at TEXT,
 PRIMARY KEY (endpoint),
 CHECK(length(auth) BETWEEN 16 AND 48),
 CHECK(length(endpoint) BETWEEN 30 AND 2048),
 CHECK(length(owner_subject) BETWEEN 1 AND 200),
 CHECK(length(p256dh) BETWEEN 80 AND 128)
) STRICT;
CREATE INDEX fbmn_catalog_private__ceo_push_subscriptions_owner ON fbmn_catalog_private__ceo_push_subscriptions (owner_subject);
CREATE INDEX fbmn_catalog_private__ceo_push_subscriptions_recent ON fbmn_catalog_private__ceo_push_subscriptions (last_seen_at DESC);
CREATE TABLE fbmn_catalog_private__ceo_request_reads (
 owner_subject TEXT NOT NULL,
 kind TEXT NOT NULL,
 request_id TEXT NOT NULL CHECK(length(request_id)=36 AND substr(request_id,9,1)='-' AND substr(request_id,14,1)='-' AND substr(request_id,19,1)='-' AND substr(request_id,24,1)='-' AND length(replace(request_id,'-',''))=32 AND replace(request_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 viewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (owner_subject, kind, request_id),
 CHECK(kind IN ('contact','outsourcing')),
 CHECK(length(owner_subject) BETWEEN 1 AND 200)
) STRICT;
CREATE INDEX fbmn_catalog_private__ceo_request_reads_expiry ON fbmn_catalog_private__ceo_request_reads (viewed_at);
CREATE TABLE fbmn_catalog_private__chat_conversations (
 session_id TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 PRIMARY KEY (session_id),
 CHECK(length(session_id)=36 AND session_id NOT GLOB '*[^0-9a-f]*')
) STRICT;
CREATE INDEX fbmn_catalog_private__chat_conversations_recent ON fbmn_catalog_private__chat_conversations (updated_at DESC, session_id);
CREATE TABLE fbmn_catalog_private__chat_turns (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 session_id TEXT NOT NULL,
 question TEXT NOT NULL,
 answer TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 FOREIGN KEY (session_id) REFERENCES fbmn_catalog_private__chat_conversations(session_id) ON DELETE CASCADE,
 CHECK(answer IS NULL OR length(answer) BETWEEN 1 AND 3000),
 CHECK(length(question) BETWEEN 1 AND 300)
) STRICT;
CREATE INDEX fbmn_catalog_private__chat_turns_session ON fbmn_catalog_private__chat_turns (session_id, id);
-- FTS5 is an offline approximation of PostgreSQL simple tsvector; validate all search callers.
CREATE VIRTUAL TABLE fbmn_catalog_private__chat_turns_fts USING fts5(question, answer,
 content='fbmn_catalog_private__chat_turns',content_rowid='id',tokenize='unicode61 remove_diacritics 0');
CREATE TRIGGER fbmn_chat_turns_fts_insert AFTER INSERT ON fbmn_catalog_private__chat_turns BEGIN
 INSERT INTO fbmn_catalog_private__chat_turns_fts(rowid,question,answer) VALUES(NEW.id,NEW.question,COALESCE(NEW.answer,''));
END;
CREATE TRIGGER fbmn_chat_turns_fts_delete AFTER DELETE ON fbmn_catalog_private__chat_turns BEGIN
 INSERT INTO fbmn_catalog_private__chat_turns_fts(fbmn_catalog_private__chat_turns_fts,rowid,question,answer) VALUES('delete',OLD.id,OLD.question,COALESCE(OLD.answer,''));
END;
CREATE TRIGGER fbmn_chat_turns_fts_update AFTER UPDATE OF question,answer ON fbmn_catalog_private__chat_turns BEGIN
 INSERT INTO fbmn_catalog_private__chat_turns_fts(fbmn_catalog_private__chat_turns_fts,rowid,question,answer) VALUES('delete',OLD.id,OLD.question,COALESCE(OLD.answer,''));
 INSERT INTO fbmn_catalog_private__chat_turns_fts(rowid,question,answer) VALUES(NEW.id,NEW.question,COALESCE(NEW.answer,''));
END;
