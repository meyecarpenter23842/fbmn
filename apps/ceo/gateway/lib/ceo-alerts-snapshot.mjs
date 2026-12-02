import {MAIL_UNREAD_SQL} from "./ceo-mail-unread.mjs";

// Rehearsal-only operation. Keep the old individual Neon queries unchanged
// until the production transport is approved. One statement returns the same
// complete aggregate counts and at most 200 IDs per inbox.
export const CEO_ALERTS_SNAPSHOT_SQL=`WITH chat AS (
 SELECT c.session_id,c.updated_at,count(*) OVER()::text AS total
 FROM fbmn_catalog_private.chat_conversations c
 LEFT JOIN fbmn_catalog_private.ceo_inbox_reads r
   ON r.owner_subject=$1 AND r.kind='chat' AND r.ref=c.session_id
 WHERE c.updated_at>coalesce(r.read_through,'epoch'::timestamptz)
 ORDER BY c.updated_at DESC LIMIT 200
), mail AS (
 SELECT ref,stamp,count(*) OVER()::text AS total
 FROM (${MAIL_UNREAD_SQL}) unread
 ORDER BY stamp DESC LIMIT 200
), requests AS (
 SELECT 'contact' AS kind,count(*)::text AS total
 FROM fbmn_catalog_private.contact_requests c
 WHERE c.status='new' AND NOT EXISTS(
   SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r
   WHERE r.owner_subject=$1 AND r.kind='contact' AND r.request_id=c.id)
 UNION ALL
 SELECT 'outsourcing',count(*)::text
 FROM fbmn_catalog_private.outsourcing_requests o
 WHERE o.status='new' AND NOT EXISTS(
   SELECT 1 FROM fbmn_catalog_private.ceo_request_reads r
   WHERE r.owner_subject=$1 AND r.kind='outsourcing' AND r.request_id=o.id)
)
SELECT coalesce((SELECT total FROM chat LIMIT 1),'0') AS chat_count,
 ARRAY(SELECT session_id::text FROM chat ORDER BY updated_at DESC) AS chat_ids,
 coalesce((SELECT total FROM mail LIMIT 1),'0') AS mail_count,
 ARRAY(SELECT ref::text FROM mail ORDER BY stamp DESC) AS mail_ids,
 (SELECT total FROM requests WHERE kind='contact') AS contact,
 (SELECT total FROM requests WHERE kind='outsourcing') AS outsourcing,
 (SELECT count(*)::text FROM fbmn_catalog_private.ceo_push_events
   WHERE delivered_at IS NULL AND attempts<5
   AND occurred_at<now()-interval '10 minutes'
   AND occurred_at>now()-interval '3 days') AS delayed_push`;

function count(value){
 if(typeof value!=="string"||!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))
  throw Error("Invalid alert count");
 return Number(value);
}
function inbox(value,ids){
 const total=count(value);
 if(!Array.isArray(ids)||ids.length!==Math.min(total,200)||
    ids.some(id=>typeof id!=="string"||!id.length))
  throw Error("Invalid alert IDs");
 return {count:total,ids};
}
export function formatAlertsSnapshot(row){
 if(!row||typeof row!=="object"||Array.isArray(row))throw Error("Invalid alert snapshot");
 const chat=inbox(row.chat_count,row.chat_ids),mail=inbox(row.mail_count,row.mail_ids);
 const contact=count(row.contact),outsourcing=count(row.outsourcing),delayedPush=count(row.delayed_push);
 const total=chat.count+mail.count+contact+outsourcing;
 if(!Number.isSafeInteger(total))throw Error("Invalid alert total");
 return {chat,mail,contact,outsourcing,delayedPush,total};
}
