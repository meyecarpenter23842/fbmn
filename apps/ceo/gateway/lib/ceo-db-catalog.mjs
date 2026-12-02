/** Fixed CEO operation catalog, derived from existing server-only SQL call sites.
 * Transport exposes names, never arbitrary SQL or SQL text. Legacy Neon is unchanged.
 * Every remote SQL statement is exactly reviewed; keep source parity tests up to date.
 */
import {CEO_ALERTS_SNAPSHOT_SQL} from "./ceo-alerts-snapshot.mjs";
const definitions = [
  {
    id:"alerts.snapshot",sql:CEO_ALERTS_SNAPSHOT_SQL,remoteSql:CEO_ALERTS_SNAPSHOT_SQL,
    params:1,fields:["chat_count","chat_ids","mail_count","mail_ids","contact","outsourcing","delayed_push"]
  },
  {
    "id": "ads.connection.read",
    "sql": "SELECT * FROM fbmn_catalog_private.ceo_ads_connections WHERE owner_subject=$1",
    "remoteSql": "SELECT owner_subject,ciphertext,customer_id,login_customer_id,currency,time_zone,customer_name FROM fbmn_catalog_private.ceo_ads_connections WHERE owner_subject=$1",
    "params": 1,
    "fields": [
      "owner_subject",
      "ciphertext",
      "customer_id",
      "login_customer_id",
      "currency",
      "time_zone",
      "customer_name"
    ]
  },
  {
    "id": "ads.connection.company",
    "sql": "SELECT * FROM fbmn_catalog_private.ceo_ads_connections ORDER BY updated_at DESC LIMIT 1",
    "remoteSql": "SELECT owner_subject,ciphertext,customer_id,login_customer_id,currency,time_zone,customer_name FROM fbmn_catalog_private.ceo_ads_connections ORDER BY updated_at DESC LIMIT 1",
    "params": 0,
    "fields": [
      "owner_subject",
      "ciphertext",
      "customer_id",
      "login_customer_id",
      "currency",
      "time_zone",
      "customer_name"
    ]
  },
  {
    "id": "ads.connection.save",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_ads_connections (owner_subject,ciphertext,updated_at) VALUES($1,$2,now()) ON CONFLICT(owner_subject) DO UPDATE SET ciphertext=excluded.ciphertext,customer_id=NULL,login_customer_id=NULL,currency=NULL,time_zone=NULL,customer_name=NULL,updated_at=now()",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_ads_connections (owner_subject,ciphertext,updated_at) VALUES($1,$2,now()) ON CONFLICT(owner_subject) DO UPDATE SET ciphertext=excluded.ciphertext,customer_id=NULL,login_customer_id=NULL,currency=NULL,time_zone=NULL,customer_name=NULL,updated_at=now()",
    "params": 2,
    "fields": []
  },
  {
    "id": "ads.connection.rotate",
    "sql": "UPDATE fbmn_catalog_private.ceo_ads_connections SET ciphertext=$2,updated_at=now() WHERE owner_subject=$1",
    "remoteSql": "UPDATE fbmn_catalog_private.ceo_ads_connections SET ciphertext=$2,updated_at=now() WHERE owner_subject=$1",
    "params": 2,
    "fields": []
  },
  {
    "id": "ads.connection.choose",
    "sql": "UPDATE fbmn_catalog_private.ceo_ads_connections SET customer_id=$2,customer_name=$3,currency=$4,time_zone=$5,login_customer_id=$6,updated_at=now() WHERE owner_subject=$1",
    "remoteSql": "UPDATE fbmn_catalog_private.ceo_ads_connections SET customer_id=$2,customer_name=$3,currency=$4,time_zone=$5,login_customer_id=$6,updated_at=now() WHERE owner_subject=$1",
    "params": 6,
    "fields": []
  },
  {
    "id": "ads.connection.delete",
    "sql": "DELETE FROM fbmn_catalog_private.ceo_ads_connections WHERE owner_subject=$1",
    "remoteSql": "DELETE FROM fbmn_catalog_private.ceo_ads_connections WHERE owner_subject=$1",
    "params": 1,
    "fields": []
  },
  {
    "id": "ads.drafts.list",
    "sql": "SELECT id::text,kind,name,payload,revision,updated_at FROM fbmn_catalog_private.ceo_ads_drafts WHERE owner_subject=$1 ORDER BY updated_at DESC LIMIT 100",
    "remoteSql": "SELECT id::text,kind,name,payload,revision,updated_at FROM fbmn_catalog_private.ceo_ads_drafts WHERE owner_subject=$1 ORDER BY updated_at DESC LIMIT 100",
    "params": 1,
    "fields": [
      "id",
      "kind",
      "name",
      "payload",
      "revision",
      "updated_at"
    ]
  },
  {
    "id": "ads.draft.insert",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_ads_drafts (owner_subject,actor_subject,kind,name,payload) VALUES($1,$2,$3,$4,$5) RETURNING id::text",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_ads_drafts (owner_subject,actor_subject,kind,name,payload) VALUES($1,$2,$3,$4,$5) RETURNING id::text",
    "params": 5,
    "fields": [
      "id"
    ]
  },
  {
    "id": "ads.draft.delete",
    "sql": "DELETE FROM fbmn_catalog_private.ceo_ads_drafts WHERE owner_subject=$1 AND id=$2::uuid",
    "remoteSql": "DELETE FROM fbmn_catalog_private.ceo_ads_drafts WHERE owner_subject=$1 AND id=$2::uuid",
    "params": 2,
    "fields": []
  },
  {
    "id": "ads.audit.insert",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_ads_audit (owner_subject,actor_subject,action,customer_id,details,status,google_request_id) VALUES($1,$2,$3,$4,$5,$6,$7)",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_ads_audit (owner_subject,actor_subject,action,customer_id,details,status,google_request_id) VALUES($1,$2,$3,$4,$5,$6,$7)",
    "params": 7,
    "fields": []
  },
  {
    "id": "ads.draft.read",
    "sql": "SELECT id::text,revision,payload FROM fbmn_catalog_private.ceo_ads_drafts WHERE owner_subject=$1 AND id=$2::uuid LIMIT 1",
    "remoteSql": "SELECT id::text,revision,payload FROM fbmn_catalog_private.ceo_ads_drafts WHERE owner_subject=$1 AND id=$2::uuid LIMIT 1",
    "params": 2,
    "fields": [
      "id",
      "revision",
      "payload"
    ]
  },
  {
    "id": "ads.approval.reserve",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_ads_approvals (approval_hash,owner_subject,action,customer_id,currency,draft_id,preview,status) VALUES($1,$2,$3,$4,$5,$6::uuid,$7,'in_flight') ON CONFLICT DO NOTHING RETURNING id::text",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_ads_approvals (approval_hash,owner_subject,action,customer_id,currency,draft_id,preview,status) VALUES($1,$2,$3,$4,$5,$6::uuid,$7,'in_flight') ON CONFLICT DO NOTHING RETURNING id::text",
    "params": 7,
    "fields": [
      "id"
    ]
  },
  {
    "id": "ads.approval.finish",
    "sql": "UPDATE fbmn_catalog_private.ceo_ads_approvals SET status=$2,result=$3,updated_at=now() WHERE id=$1::uuid",
    "remoteSql": "UPDATE fbmn_catalog_private.ceo_ads_approvals SET status=$2,result=$3,updated_at=now() WHERE id=$1::uuid",
    "params": 3,
    "fields": []
  },
  {
    "id": "ads.draft.update",
    "sql": "UPDATE fbmn_catalog_private.ceo_ads_drafts SET name=$4,kind=$5,payload=$6,revision=revision+1,updated_at=now() WHERE id=$2::uuid AND owner_subject=$1 AND revision=$3",
    "remoteSql": "UPDATE fbmn_catalog_private.ceo_ads_drafts SET name=$4,kind=$5,payload=$6,revision=revision+1,updated_at=now() WHERE id=$2::uuid AND owner_subject=$1 AND revision=$3",
    "params": 6,
    "fields": []
  },
  {
    "id": "gsc.grant.read",
    "sql": "SELECT ciphertext FROM fbmn_catalog_private.ceo_gsc_oauth_grants WHERE owner_subject=$1",
    "remoteSql": "SELECT ciphertext FROM fbmn_catalog_private.ceo_gsc_oauth_grants WHERE owner_subject=$1",
    "params": 1,
    "fields": [
      "ciphertext"
    ]
  },
  {
    "id": "gsc.grant.save",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_gsc_oauth_grants(owner_subject,ciphertext,updated_at) VALUES($1,$2,now()) ON CONFLICT(owner_subject) DO UPDATE SET ciphertext=excluded.ciphertext,updated_at=now()",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_gsc_oauth_grants(owner_subject,ciphertext,updated_at) VALUES($1,$2,now()) ON CONFLICT(owner_subject) DO UPDATE SET ciphertext=excluded.ciphertext,updated_at=now()",
    "params": 2,
    "fields": []
  },
  {
    "id": "gsc.grant.delete",
    "sql": "DELETE FROM fbmn_catalog_private.ceo_gsc_oauth_grants WHERE owner_subject=$1",
    "remoteSql": "DELETE FROM fbmn_catalog_private.ceo_gsc_oauth_grants WHERE owner_subject=$1",
    "params": 1,
    "fields": []
  },
  {
    "id": "gsc.grant.company",
    "sql": "SELECT owner_subject,ciphertext FROM fbmn_catalog_private.ceo_gsc_oauth_grants ORDER BY updated_at DESC LIMIT 1",
    "remoteSql": "SELECT owner_subject,ciphertext FROM fbmn_catalog_private.ceo_gsc_oauth_grants ORDER BY updated_at DESC LIMIT 1",
    "params": 0,
    "fields": [
      "owner_subject",
      "ciphertext"
    ]
  },
  {
    "id": "mail.cutover",
    "sql": "\n  SELECT cutover_at FROM fbmn_catalog_private.ceo_mail_scan WHERE id=1",
    "remoteSql": "\n  SELECT cutover_at FROM fbmn_catalog_private.ceo_mail_scan WHERE id=1",
    "params": 0,
    "fields": [
      "cutover_at"
    ]
  },
  {
    "id": "mail.index",
    "sql": "\n  INSERT INTO fbmn_catalog_private.ceo_mail_catalog(ref,occurred_at,notice_eligible)\n  SELECT input.ref,input.occurred_at,input.occurred_at >= $3::timestamptz\n  FROM unnest($1::text[],$2::timestamptz[]) AS input(ref,occurred_at)\n  ON CONFLICT(ref) DO UPDATE\n   SET occurred_at=GREATEST(fbmn_catalog_private.ceo_mail_catalog.occurred_at,excluded.occurred_at),\n       notice_eligible=fbmn_catalog_private.ceo_mail_catalog.notice_eligible OR excluded.notice_eligible,\n       indexed_at=now()",
    "remoteSql": "\n  INSERT INTO fbmn_catalog_private.ceo_mail_catalog(ref,occurred_at,notice_eligible)\n  SELECT input.ref,input.occurred_at,input.occurred_at >= $3::timestamptz\n  FROM unnest($1::text[],$2::timestamptz[]) AS input(ref,occurred_at)\n  ON CONFLICT(ref) DO UPDATE\n   SET occurred_at=GREATEST(fbmn_catalog_private.ceo_mail_catalog.occurred_at,excluded.occurred_at),\n       notice_eligible=fbmn_catalog_private.ceo_mail_catalog.notice_eligible OR excluded.notice_eligible,\n       indexed_at=now()",
    "params": 3,
    "fields": []
  },
  {
    "id": "mail.unread",
    "sql": "\n  SELECT unread.ref FROM (\n SELECT m.ref,m.stamp FROM (\n  SELECT ref,max(occurred_at) AS stamp FROM (\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_push_events\n    WHERE kind='mail'\n   UNION ALL\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_mail_catalog\n    WHERE notice_eligible\n  ) entries GROUP BY ref) m\n LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n   ON r.owner_subject=$1 AND r.kind='mail' AND r.ref=m.ref\n WHERE m.stamp>coalesce(r.read_through,'epoch'::timestamptz)) unread\n  WHERE unread.ref=ANY($2::text[])",
    "remoteSql": "\n  SELECT unread.ref FROM (\n SELECT m.ref,m.stamp FROM (\n  SELECT ref,max(occurred_at) AS stamp FROM (\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_push_events\n    WHERE kind='mail'\n   UNION ALL\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_mail_catalog\n    WHERE notice_eligible\n  ) entries GROUP BY ref) m\n LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n   ON r.owner_subject=$1 AND r.kind='mail' AND r.ref=m.ref\n WHERE m.stamp>coalesce(r.read_through,'epoch'::timestamptz)) unread\n  WHERE unread.ref=ANY($2::text[])",
    "params": 2,
    "fields": [
      "ref"
    ]
  },
  {
    "id": "mail.scan.lease",
    "sql": "\n  UPDATE fbmn_catalog_private.ceo_mail_scan SET scanned_at=now()\n   WHERE id=1 AND (scanned_at IS NULL OR scanned_at<now()-interval '2 minutes')\n  RETURNING scan_cursor,cutover_at",
    "remoteSql": "\n  UPDATE fbmn_catalog_private.ceo_mail_scan SET scanned_at=now()\n   WHERE id=1 AND (scanned_at IS NULL OR scanned_at<now()-interval '2 minutes')\n  RETURNING scan_cursor,cutover_at",
    "params": 0,
    "fields": [
      "scan_cursor",
      "cutover_at"
    ]
  },
  {
    "id": "mail.scan.cursor",
    "sql": "\n    UPDATE fbmn_catalog_private.ceo_mail_scan\n      SET scan_cursor=$1,\n       scanned_at=CASE WHEN $1::text IS NULL THEN now() ELSE NULL END\n    WHERE id=1",
    "remoteSql": "\n    UPDATE fbmn_catalog_private.ceo_mail_scan\n      SET scan_cursor=$1,\n       scanned_at=CASE WHEN $1::text IS NULL THEN now() ELSE NULL END\n    WHERE id=1",
    "params": 1,
    "fields": []
  },
  {
    "id": "receipt.list",
    "sql": "SELECT request_id::text AS id,viewed_at FROM fbmn_catalog_private.ceo_request_reads WHERE owner_subject=$1 AND kind=$2 AND request_id=ANY($3::uuid[])",
    "remoteSql": "SELECT request_id::text AS id,viewed_at FROM fbmn_catalog_private.ceo_request_reads WHERE owner_subject=$1 AND kind=$2 AND request_id=ANY($3::uuid[])",
    "params": 3,
    "fields": [
      "id",
      "viewed_at"
    ]
  },
  {
    "id": "receipt.insert.contact",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_request_reads(owner_subject,kind,request_id) SELECT $1,$2,id FROM fbmn_catalog_private.contact_requests WHERE id=$3::uuid ON CONFLICT DO NOTHING RETURNING viewed_at",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_request_reads(owner_subject,kind,request_id) SELECT $1,$2,id FROM fbmn_catalog_private.contact_requests WHERE id=$3::uuid ON CONFLICT DO NOTHING RETURNING viewed_at",
    "params": 3,
    "fields": [
      "viewed_at"
    ]
  },
  {
    "id": "receipt.insert.outsourcing",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_request_reads(owner_subject,kind,request_id) SELECT $1,$2,id FROM fbmn_catalog_private.outsourcing_requests WHERE id=$3::uuid ON CONFLICT DO NOTHING RETURNING viewed_at",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_request_reads(owner_subject,kind,request_id) SELECT $1,$2,id FROM fbmn_catalog_private.outsourcing_requests WHERE id=$3::uuid ON CONFLICT DO NOTHING RETURNING viewed_at",
    "params": 3,
    "fields": [
      "viewed_at"
    ]
  },
  {
    "id": "receipt.read",
    "sql": "SELECT viewed_at FROM fbmn_catalog_private.ceo_request_reads WHERE owner_subject=$1 AND kind=$2 AND request_id=$3::uuid",
    "remoteSql": "SELECT viewed_at FROM fbmn_catalog_private.ceo_request_reads WHERE owner_subject=$1 AND kind=$2 AND request_id=$3::uuid",
    "params": 3,
    "fields": [
      "viewed_at"
    ]
  },
  {
    "id": "push.subscription.save",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_push_subscriptions(endpoint,owner_subject,p256dh,auth) VALUES($1,$2,$3,$4) ON CONFLICT(endpoint) DO UPDATE SET owner_subject=excluded.owner_subject, p256dh=excluded.p256dh,auth=excluded.auth,last_seen_at=now()",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_push_subscriptions(endpoint,owner_subject,p256dh,auth) VALUES($1,$2,$3,$4) ON CONFLICT(endpoint) DO UPDATE SET owner_subject=excluded.owner_subject, p256dh=excluded.p256dh,auth=excluded.auth,last_seen_at=now()",
    "params": 4,
    "fields": []
  },
  {
    "id": "push.subscription.delete",
    "sql": "DELETE FROM fbmn_catalog_private.ceo_push_subscriptions WHERE endpoint=$1 AND owner_subject=$2",
    "remoteSql": "DELETE FROM fbmn_catalog_private.ceo_push_subscriptions WHERE endpoint=$1 AND owner_subject=$2",
    "params": 2,
    "fields": []
  },
  {
    "id": "push.test.claim",
    "sql": "\n   UPDATE fbmn_catalog_private.ceo_push_subscriptions\n    SET last_test_at=now()\n    WHERE endpoint=$1 AND owner_subject=$2\n      AND last_seen_at>now()-interval '180 days'\n      AND (last_test_at IS NULL OR last_test_at<now()-interval '60 seconds')\n    RETURNING endpoint,p256dh,auth",
    "remoteSql": "\n   UPDATE fbmn_catalog_private.ceo_push_subscriptions\n    SET last_test_at=now()\n    WHERE endpoint=$1 AND owner_subject=$2\n      AND last_seen_at>now()-interval '180 days'\n      AND (last_test_at IS NULL OR last_test_at<now()-interval '60 seconds')\n    RETURNING endpoint,p256dh,auth",
    "params": 2,
    "fields": [
      "endpoint",
      "p256dh",
      "auth"
    ]
  },
  {
    "id": "mail.webhook",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_push_events(event_key,kind,ref,occurred_at) VALUES($1,'mail',$2,$3) ON CONFLICT(event_key) DO NOTHING",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_push_events(event_key,kind,ref,occurred_at) VALUES($1,'mail',$2,$3) ON CONFLICT(event_key) DO NOTHING",
    "params": 3,
    "fields": []
  },
  {
    "id": "alerts.chat",
    "sql": "\n    SELECT c.session_id, count(*) OVER()::text AS total\n    FROM fbmn_catalog_private.chat_conversations c\n    LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n      ON r.owner_subject=$1 AND r.kind='chat' AND r.ref=c.session_id\n    WHERE c.updated_at>coalesce(r.read_through,'epoch'::timestamptz)\n    ORDER BY c.updated_at DESC LIMIT 200",
    "remoteSql": "\n    SELECT c.session_id, count(*) OVER()::text AS total\n    FROM fbmn_catalog_private.chat_conversations c\n    LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n      ON r.owner_subject=$1 AND r.kind='chat' AND r.ref=c.session_id\n    WHERE c.updated_at>coalesce(r.read_through,'epoch'::timestamptz)\n    ORDER BY c.updated_at DESC LIMIT 200",
    "params": 1,
    "fields": [
      "session_id",
      "total"
    ]
  },
  {
    "id": "alerts.mail",
    "sql": "\n    SELECT ref,count(*) OVER()::text AS total\n    FROM (\n SELECT m.ref,m.stamp FROM (\n  SELECT ref,max(occurred_at) AS stamp FROM (\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_push_events\n    WHERE kind='mail'\n   UNION ALL\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_mail_catalog\n    WHERE notice_eligible\n  ) entries GROUP BY ref) m\n LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n   ON r.owner_subject=$1 AND r.kind='mail' AND r.ref=m.ref\n WHERE m.stamp>coalesce(r.read_through,'epoch'::timestamptz)) unread\n    ORDER BY stamp DESC LIMIT 200",
    "remoteSql": "\n    SELECT ref,count(*) OVER()::text AS total\n    FROM (\n SELECT m.ref,m.stamp FROM (\n  SELECT ref,max(occurred_at) AS stamp FROM (\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_push_events\n    WHERE kind='mail'\n   UNION ALL\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_mail_catalog\n    WHERE notice_eligible\n  ) entries GROUP BY ref) m\n LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n   ON r.owner_subject=$1 AND r.kind='mail' AND r.ref=m.ref\n WHERE m.stamp>coalesce(r.read_through,'epoch'::timestamptz)) unread\n    ORDER BY stamp DESC LIMIT 200",
    "params": 1,
    "fields": [
      "ref",
      "total"
    ]
  },
  {
    "id": "alerts.requests",
    "sql": "\n    SELECT 'contact' AS kind,count(*)::text AS total\n     FROM fbmn_catalog_private.contact_requests c\n     WHERE c.status='new' AND NOT EXISTS(\n      SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r\n      WHERE r.owner_subject=$1 AND r.kind='contact' AND r.request_id=c.id)\n    UNION ALL\n    SELECT 'outsourcing',count(*)::text\n     FROM fbmn_catalog_private.outsourcing_requests o\n     WHERE o.status='new' AND NOT EXISTS(\n      SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r\n      WHERE r.owner_subject=$1 AND r.kind='outsourcing' AND r.request_id=o.id)",
    "remoteSql": "\n    SELECT 'contact' AS kind,count(*)::text AS total\n     FROM fbmn_catalog_private.contact_requests c\n     WHERE c.status='new' AND NOT EXISTS(\n      SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r\n      WHERE r.owner_subject=$1 AND r.kind='contact' AND r.request_id=c.id)\n    UNION ALL\n    SELECT 'outsourcing',count(*)::text\n     FROM fbmn_catalog_private.outsourcing_requests o\n     WHERE o.status='new' AND NOT EXISTS(\n      SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r\n      WHERE r.owner_subject=$1 AND r.kind='outsourcing' AND r.request_id=o.id)",
    "params": 1,
    "fields": [
      "kind",
      "total"
    ]
  },
  {
    "id": "alerts.delayed",
    "sql": "\n    SELECT count(*)::text AS n FROM fbmn_catalog_private.ceo_push_events\n    WHERE delivered_at IS NULL AND attempts<5\n    AND occurred_at<now()-interval '10 minutes'\n    AND occurred_at>now()-interval '3 days'",
    "remoteSql": "\n    SELECT count(*)::text AS n FROM fbmn_catalog_private.ceo_push_events\n    WHERE delivered_at IS NULL AND attempts<5\n    AND occurred_at<now()-interval '10 minutes'\n    AND occurred_at>now()-interval '3 days'",
    "params": 0,
    "fields": [
      "n"
    ]
  },
  {
    "id": "alerts.mark.chat",
    "sql": "\n    INSERT INTO fbmn_catalog_private.ceo_inbox_reads\n      (owner_subject,kind,ref,read_through)\n    SELECT $1,'chat',$2,t.created_at FROM fbmn_catalog_private.chat_turns t\n    WHERE t.session_id=$2 AND t.id=$3::bigint\n    ON CONFLICT(owner_subject,kind,ref)\n    DO UPDATE SET read_through=GREATEST(\n      fbmn_catalog_private.ceo_inbox_reads.read_through,excluded.read_through)",
    "remoteSql": "\n    INSERT INTO fbmn_catalog_private.ceo_inbox_reads\n      (owner_subject,kind,ref,read_through)\n    SELECT $1,'chat',$2,t.created_at FROM fbmn_catalog_private.chat_turns t\n    WHERE t.session_id=$2 AND t.id=$3::bigint\n    ON CONFLICT(owner_subject,kind,ref)\n    DO UPDATE SET read_through=GREATEST(\n      fbmn_catalog_private.ceo_inbox_reads.read_through,excluded.read_through)",
    "params": 3,
    "fields": []
  },
  {
    "id": "alerts.mark.mail",
    "sql": "\n    INSERT INTO fbmn_catalog_private.ceo_inbox_reads\n      (owner_subject,kind,ref,read_through)\n    SELECT $1,'mail',$2,m.stamp\n    FROM (\n  SELECT ref,max(occurred_at) AS stamp FROM (\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_push_events\n    WHERE kind='mail'\n   UNION ALL\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_mail_catalog\n  ) entries GROUP BY ref) m WHERE m.ref=$2\n    ON CONFLICT(owner_subject,kind,ref)\n    DO UPDATE SET read_through=GREATEST(\n      fbmn_catalog_private.ceo_inbox_reads.read_through,excluded.read_through)",
    "remoteSql": "\n    INSERT INTO fbmn_catalog_private.ceo_inbox_reads\n      (owner_subject,kind,ref,read_through)\n    SELECT $1,'mail',$2,m.stamp\n    FROM (\n  SELECT ref,max(occurred_at) AS stamp FROM (\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_push_events\n    WHERE kind='mail'\n   UNION ALL\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_mail_catalog\n  ) entries GROUP BY ref) m WHERE m.ref=$2\n    ON CONFLICT(owner_subject,kind,ref)\n    DO UPDATE SET read_through=GREATEST(\n      fbmn_catalog_private.ceo_inbox_reads.read_through,excluded.read_through)",
    "params": 2,
    "fields": []
  },
  {
    "id": "push.prune.events",
    "sql": "DELETE FROM fbmn_catalog_private.ceo_push_events WHERE occurred_at<now()-interval '90 days'",
    "remoteSql": "DELETE FROM fbmn_catalog_private.ceo_push_events WHERE occurred_at<now()-interval '90 days'",
    "params": 0,
    "fields": []
  },
  {
    "id": "push.prune.subscriptions",
    "sql": "DELETE FROM fbmn_catalog_private.ceo_push_subscriptions WHERE last_seen_at<now()-interval '180 days'",
    "remoteSql": "DELETE FROM fbmn_catalog_private.ceo_push_subscriptions WHERE last_seen_at<now()-interval '180 days'",
    "params": 0,
    "fields": []
  },
  {
    "id": "push.earliest",
    "sql": "SELECT min(created_at) AS since FROM fbmn_catalog_private.ceo_push_subscriptions WHERE last_seen_at>now()-interval '180 days'",
    "remoteSql": "SELECT min(created_at) AS since FROM fbmn_catalog_private.ceo_push_subscriptions WHERE last_seen_at>now()-interval '180 days'",
    "params": 0,
    "fields": [
      "since"
    ]
  },
  {
    "id": "push.enqueue",
    "sql": "\n    INSERT INTO fbmn_catalog_private.ceo_push_events(event_key,kind,ref,occurred_at)\n    SELECT event_key,kind,ref,occurred_at FROM (\n      SELECT 'contact:'||id::text AS event_key,'contact'::text AS kind,\n       id::text AS ref,created_at AS occurred_at\n      FROM fbmn_catalog_private.contact_requests\n      UNION ALL\n      SELECT 'outsourcing:'||id::text,'outsourcing',id::text,created_at\n      FROM fbmn_catalog_private.outsourcing_requests\n      UNION ALL\n      SELECT (CASE WHEN t.prev_at IS NULL THEN 'chat:'||t.session_id\n        ELSE 'chat:'||t.session_id||':'||t.id::text END),'chat',\n        t.session_id,t.created_at\n      FROM (\n        SELECT session_id,id,created_at,\n          LAG(created_at) OVER(PARTITION BY session_id ORDER BY id) AS prev_at\n        FROM fbmn_catalog_private.chat_turns\n      ) t\n      WHERE t.prev_at IS NULL OR t.created_at-t.prev_at>=interval '30 minutes'\n    ) e WHERE occurred_at>=$1 AND occurred_at>=now()-interval '3 days'\n    ON CONFLICT(event_key) DO NOTHING",
    "remoteSql": "\n    INSERT INTO fbmn_catalog_private.ceo_push_events(event_key,kind,ref,occurred_at)\n    SELECT event_key,kind,ref,occurred_at FROM (\n      SELECT 'contact:'||id::text AS event_key,'contact'::text AS kind,\n       id::text AS ref,created_at AS occurred_at\n      FROM fbmn_catalog_private.contact_requests\n      UNION ALL\n      SELECT 'outsourcing:'||id::text,'outsourcing',id::text,created_at\n      FROM fbmn_catalog_private.outsourcing_requests\n      UNION ALL\n      SELECT (CASE WHEN t.prev_at IS NULL THEN 'chat:'||t.session_id\n        ELSE 'chat:'||t.session_id||':'||t.id::text END),'chat',\n        t.session_id,t.created_at\n      FROM (\n        SELECT session_id,id,created_at,\n          LAG(created_at) OVER(PARTITION BY session_id ORDER BY id) AS prev_at\n        FROM fbmn_catalog_private.chat_turns\n      ) t\n      WHERE t.prev_at IS NULL OR t.created_at-t.prev_at>=interval '30 minutes'\n    ) e WHERE occurred_at>=$1 AND occurred_at>=now()-interval '3 days'\n    ON CONFLICT(event_key) DO NOTHING",
    "params": 1,
    "fields": []
  },
  {
    "id": "push.claim",
    "sql": "WITH claimed AS (SELECT event_key FROM fbmn_catalog_private.ceo_push_events WHERE delivered_at IS NULL AND attempts<5 AND (claimed_until IS NULL OR claimed_until<now()) ORDER BY occurred_at LIMIT 4 FOR UPDATE SKIP LOCKED) UPDATE fbmn_catalog_private.ceo_push_events AS e SET claimed_until=now()+interval '4 minutes' FROM claimed c WHERE e.event_key=c.event_key RETURNING e.event_key,e.kind,e.ref,e.occurred_at",
    "remoteSql": "WITH claimed AS (SELECT event_key FROM fbmn_catalog_private.ceo_push_events WHERE delivered_at IS NULL AND attempts<5 AND (claimed_until IS NULL OR claimed_until<now()) ORDER BY occurred_at LIMIT 4 FOR UPDATE SKIP LOCKED) UPDATE fbmn_catalog_private.ceo_push_events AS e SET claimed_until=now()+interval '4 minutes' FROM claimed c WHERE e.event_key=c.event_key RETURNING e.event_key,e.kind,e.ref,e.occurred_at",
    "params": 0,
    "fields": [
      "event_key",
      "kind",
      "ref",
      "occurred_at"
    ]
  },
  {
    "id": "push.badge",
    "sql": "\n      SELECT (\n       (SELECT count(*) FROM fbmn_catalog_private.chat_conversations c\n        LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n        ON r.owner_subject=$1 AND r.kind='chat' AND r.ref=c.session_id\n        WHERE c.updated_at>coalesce(r.read_through,'epoch'::timestamptz))\n       +(SELECT count(*) FROM (\n SELECT m.ref,m.stamp FROM (\n  SELECT ref,max(occurred_at) AS stamp FROM (\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_push_events\n    WHERE kind='mail'\n   UNION ALL\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_mail_catalog\n    WHERE notice_eligible\n  ) entries GROUP BY ref) m\n LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n   ON r.owner_subject=$1 AND r.kind='mail' AND r.ref=m.ref\n WHERE m.stamp>coalesce(r.read_through,'epoch'::timestamptz)) mail_unread)\n       +(SELECT count(*) FROM fbmn_catalog_private.contact_requests c\n        WHERE c.status='new' AND NOT EXISTS(\n         SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r\n         WHERE r.owner_subject=$1 AND r.kind='contact' AND r.request_id=c.id))\n       +(SELECT count(*) FROM fbmn_catalog_private.outsourcing_requests o\n        WHERE o.status='new' AND NOT EXISTS(\n         SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r\n         WHERE r.owner_subject=$1 AND r.kind='outsourcing' AND r.request_id=o.id))\n      )::text AS total",
    "remoteSql": "\n      SELECT (\n       (SELECT count(*) FROM fbmn_catalog_private.chat_conversations c\n        LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n        ON r.owner_subject=$1 AND r.kind='chat' AND r.ref=c.session_id\n        WHERE c.updated_at>coalesce(r.read_through,'epoch'::timestamptz))\n       +(SELECT count(*) FROM (\n SELECT m.ref,m.stamp FROM (\n  SELECT ref,max(occurred_at) AS stamp FROM (\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_push_events\n    WHERE kind='mail'\n   UNION ALL\n   SELECT ref,occurred_at FROM fbmn_catalog_private.ceo_mail_catalog\n    WHERE notice_eligible\n  ) entries GROUP BY ref) m\n LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r\n   ON r.owner_subject=$1 AND r.kind='mail' AND r.ref=m.ref\n WHERE m.stamp>coalesce(r.read_through,'epoch'::timestamptz)) mail_unread)\n       +(SELECT count(*) FROM fbmn_catalog_private.contact_requests c\n        WHERE c.status='new' AND NOT EXISTS(\n         SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r\n         WHERE r.owner_subject=$1 AND r.kind='contact' AND r.request_id=c.id))\n       +(SELECT count(*) FROM fbmn_catalog_private.outsourcing_requests o\n        WHERE o.status='new' AND NOT EXISTS(\n         SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r\n         WHERE r.owner_subject=$1 AND r.kind='outsourcing' AND r.request_id=o.id))\n      )::text AS total",
    "params": 1,
    "fields": [
      "total"
    ]
  },
  {
    "id": "push.pending",
    "sql": "SELECT s.endpoint,s.p256dh,s.auth,s.created_at,s.owner_subject FROM fbmn_catalog_private.ceo_push_subscriptions s JOIN fbmn_admin.principals p ON p.auth_subject=s.owner_subject WHERE p.enabled=true AND (p.role='owner' OR EXISTS ( SELECT 1 FROM fbmn_admin.principal_permissions gp WHERE gp.auth_subject=p.auth_subject AND gp.permission_key='ceo.notifications')) AND s.last_seen_at>=now()-interval '180 days' AND s.created_at<=$2 AND NOT EXISTS (SELECT 1 FROM fbmn_catalog_private.ceo_push_delivery_receipts r WHERE r.event_key=$1 AND r.endpoint=s.endpoint) ORDER BY s.created_at,s.endpoint LIMIT 31",
    "remoteSql": "SELECT s.endpoint,s.p256dh,s.auth,s.created_at,s.owner_subject FROM fbmn_catalog_private.ceo_push_subscriptions s JOIN fbmn_admin.principals p ON p.auth_subject=s.owner_subject WHERE p.enabled=true AND (p.role='owner' OR EXISTS ( SELECT 1 FROM fbmn_admin.principal_permissions gp WHERE gp.auth_subject=p.auth_subject AND gp.permission_key='ceo.notifications')) AND s.last_seen_at>=now()-interval '180 days' AND s.created_at<=$2 AND NOT EXISTS (SELECT 1 FROM fbmn_catalog_private.ceo_push_delivery_receipts r WHERE r.event_key=$1 AND r.endpoint=s.endpoint) ORDER BY s.created_at,s.endpoint LIMIT 31",
    "params": 2,
    "fields": [
      "endpoint",
      "p256dh",
      "auth",
      "created_at",
      "owner_subject"
    ]
  },
  {
    "id": "push.receipt",
    "sql": "INSERT INTO fbmn_catalog_private.ceo_push_delivery_receipts(event_key,endpoint) VALUES($1,$2) ON CONFLICT DO NOTHING",
    "remoteSql": "INSERT INTO fbmn_catalog_private.ceo_push_delivery_receipts(event_key,endpoint) VALUES($1,$2) ON CONFLICT DO NOTHING",
    "params": 2,
    "fields": []
  },
  {
    "id": "push.expire",
    "sql": "DELETE FROM fbmn_catalog_private.ceo_push_subscriptions WHERE endpoint=$1",
    "remoteSql": "DELETE FROM fbmn_catalog_private.ceo_push_subscriptions WHERE endpoint=$1",
    "params": 1,
    "fields": []
  },
  {
    "id": "push.failed",
    "sql": "UPDATE fbmn_catalog_private.ceo_push_events SET attempts=attempts+1,claimed_until=now()+interval '5 minutes' WHERE event_key=$1",
    "remoteSql": "UPDATE fbmn_catalog_private.ceo_push_events SET attempts=attempts+1,claimed_until=now()+interval '5 minutes' WHERE event_key=$1",
    "params": 1,
    "fields": []
  },
  {
    "id": "push.more",
    "sql": "UPDATE fbmn_catalog_private.ceo_push_events SET claimed_until=NULL WHERE event_key=$1",
    "remoteSql": "UPDATE fbmn_catalog_private.ceo_push_events SET claimed_until=NULL WHERE event_key=$1",
    "params": 1,
    "fields": []
  },
  {
    "id": "push.done",
    "sql": "UPDATE fbmn_catalog_private.ceo_push_events SET delivered_at=now(),claimed_until=NULL WHERE event_key=$1",
    "remoteSql": "UPDATE fbmn_catalog_private.ceo_push_events SET delivered_at=now(),claimed_until=NULL WHERE event_key=$1",
    "params": 1,
    "fields": []
  }
];
const byId=new Map(),bySql=new Map();
for(const definition of definitions){
  const entry=Object.freeze({...definition,fields:Object.freeze(definition.fields)});
  if(byId.has(entry.id)||bySql.has(entry.sql))throw Error("Duplicate CEO operation");
  byId.set(entry.id,entry);
  bySql.set(entry.sql,entry);
}
export const CEO_DB_OPERATIONS=Object.freeze([...byId.keys()]);
export const operationById=id=>typeof id==="string"?byId.get(id):undefined;
export const operationBySql=sql=>typeof sql==="string"?bySql.get(sql):undefined;
export function validOperationParams(operation,values){
  if(!operation||!Array.isArray(values)||values.length!==operation.params)return false;
  const scalar=v=>v===null||typeof v==="boolean"||
    (typeof v==="string"&&v.length<=64000)||
    (typeof v==="number"&&Number.isSafeInteger(v));
  return values.every(v=>scalar(v)||(Array.isArray(v)&&v.length<=500&&v.every(scalar)));
}
export function serializeOperationResult(operation,result){
  if(!operation||!Array.isArray(result?.rows)||result.rows.length>500||
     !(result.rowCount===null||(Number.isSafeInteger(result.rowCount)&&result.rowCount>=0)))throw Error("Invalid CEO DB result");
  if(operation.fields.length===0&&result.rows.length!==0)throw Error("Unexpected CEO DB rows");
  return {rows:result.rows.map(row=>{
    if(!row||typeof row!=="object"||Array.isArray(row))throw Error("Invalid CEO DB row");
    return Object.fromEntries(operation.fields.map(field=>{
      if(!Object.hasOwn(row,field))throw Error("Unexpected CEO DB projection");
      const v=row[field];return [field,v instanceof Date?v.toISOString():v];
    }));
  }),rowCount:result.rowCount};
}
export function hydrateOperationResult(operation,result){
  const normalized=serializeOperationResult(operation,result);
  const dates=new Set(["cutover_at","since","occurred_at","created_at","viewed_at","updated_at"]);
  return {...normalized,rows:normalized.rows.map(row=>Object.fromEntries(Object.entries(row).map(([field,v])=>{
    if(!dates.has(field)||v===null)return [field,v];
    if(typeof v!=="string"||!Number.isFinite(Date.parse(v)))throw Error("Invalid CEO DB timestamp");
    return [field,new Date(v)];
  })))};
}
