-- DB02-02: fbmn_admin, eight tables, manually ported from production metadata
-- and verified PostgreSQL enum/defaults on 2026-12-01. No seed or Auth data.
-- The runner must enable and verify foreign_keys on its connection.
CREATE TABLE fbmn_admin__channels (
 code TEXT NOT NULL PRIMARY KEY CHECK(code IN ('public_web','dealer_app','consumer_app')),
 label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 100)
) STRICT;
CREATE TABLE fbmn_admin__principals (
 auth_subject TEXT NOT NULL PRIMARY KEY CHECK(length(auth_subject) BETWEEN 1 AND 200 AND instr(auth_subject,char(0))=0),
 role TEXT NOT NULL CHECK(role IN ('viewer','editor','publisher','pricing','admin','owner','ceo')),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 approved_by TEXT NOT NULL CHECK(length(approved_by)>0 AND instr(approved_by,char(0))=0),
 approved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647)
) STRICT;
CREATE UNIQUE INDEX fbmn_admin__principals_single_owner_idx ON fbmn_admin__principals((1)) WHERE role='owner';
CREATE TABLE fbmn_admin__user01_permissions (
 permission_key TEXT NOT NULL PRIMARY KEY CHECK(
   (substr(permission_key,1,6)='admin.' AND length(permission_key)>6 AND substr(permission_key,7) NOT GLOB '*[^a-z.]*')
   OR (substr(permission_key,1,4)='ceo.' AND length(permission_key)>4 AND substr(permission_key,5) NOT GLOB '*[^a-z.]*')
 ) CHECK(instr(permission_key,char(0))=0)
) STRICT;
CREATE TABLE fbmn_admin__principal_channels (
 auth_subject TEXT NOT NULL REFERENCES fbmn_admin__principals(auth_subject) ON DELETE CASCADE,
 channel_code TEXT NOT NULL REFERENCES fbmn_admin__channels(code),
 PRIMARY KEY(auth_subject,channel_code)
) STRICT;
CREATE TABLE fbmn_admin__principal_permissions (
 auth_subject TEXT NOT NULL REFERENCES fbmn_admin__principals(auth_subject) ON DELETE CASCADE,
 permission_key TEXT NOT NULL REFERENCES fbmn_admin__user01_permissions(permission_key),
 PRIMARY KEY(auth_subject,permission_key)
) STRICT;
CREATE TABLE fbmn_admin__config_revisions (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 resource_key TEXT NOT NULL CHECK(length(resource_key) BETWEEN 1 AND 100 AND substr(resource_key,1,1) GLOB '[a-z]' AND resource_key NOT GLOB '*[^a-z0-9_.-]*' AND instr(resource_key,char(0))=0),
 channel_code TEXT REFERENCES fbmn_admin__channels(code),
 revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 2147483647),
 value_json TEXT NOT NULL CHECK(CASE WHEN json_valid(value_json) THEN json_type(value_json)='object' ELSE 0 END),
 actor_subject TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE UNIQUE INDEX fbmn_admin__config_scope_revision_unique ON fbmn_admin__config_revisions(resource_key,COALESCE(channel_code,'_global'),revision);
CREATE TABLE fbmn_admin__audit_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 auth_subject TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('session.read','channels.read','publish.check','pricing.check','catalogue.manage','pricing.private','cms.manage','website.layout','website.catalogue','users.manage')),
 outcome TEXT NOT NULL CHECK(outcome IN ('allowed','denied')),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE INDEX fbmn_admin__audit_actor_at_idx ON fbmn_admin__audit_events(auth_subject,created_at DESC);
CREATE TABLE fbmn_admin__user01_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 actor_subject TEXT NOT NULL,
 target_subject TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('create','update')),
 role TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')
) STRICT;
CREATE INDEX fbmn_admin__user01_audit_actor_idx ON fbmn_admin__user01_audit(actor_subject,created_at DESC);
