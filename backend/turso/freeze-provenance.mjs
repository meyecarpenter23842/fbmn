// Read-only origin clock binding: final Neon snapshot MUST start after the
// operator has frozen ALL business writers. An earlier archive cannot be
// rescued by setting approval flags after it was taken.
const fail=code=>{throw Error(code);};
export function canonicalFreezeInstant(raw){
 if(typeof raw!=="string")fail("reviewed_freeze_timestamp_invalid");
 const m=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.(\d{3,6})Z$/.exec(raw);
 if(!m)fail("reviewed_freeze_timestamp_invalid");
 const date=new Date(raw);
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,19)!==m[1]||
   Number(m[1].slice(0,4))<2000)
  fail("reviewed_freeze_timestamp_invalid");
 return m[1]+"."+m[2].padEnd(6,"0")+"Z";
}
export function assertFreezePrecedesSnapshot(metadata,frozenAt){
 const marked=canonicalFreezeInstant(frozenAt);
 if(metadata?.source_freeze_at!==marked||metadata?.source_freeze_attestation!=="writes_frozen_before_export")
  fail("reviewed_snapshot_not_frozen_at_export");
 const started=canonicalFreezeInstant(metadata.source_transaction_started_at);
 if(marked>started)fail("reviewed_snapshot_predates_source_freeze");
 // JS exported_at is only a secondary sanity check; the authoritative
 // boundary is the PostgreSQL server clock at BEGIN of repeatable-read export.
 const finished=canonicalFreezeInstant(metadata.exported_at);
 if(started>finished)fail("reviewed_snapshot_clock_inconsistent");
 return {source_frozen_at:marked,source_transaction_started_at:started};
}
