/** Shared allowlist for reports crossing the Worker / Actions boundary. */
export const OPS_CHECKS = Object.freeze(["health","schema","counts","activity","session"]);
const SCHEMAS = new Set(["fbmn_admin","fbmn_catalog","fbmn_catalog_private","fbmn_public","futurebook"]);
const FIELDS = Object.freeze({
  health: ["server_version_num"],
  schema: ["schema","tables","views","sequences"],
  counts: ["schema_name","row_count"],
  activity: ["connections","xact_commit","xact_rollback","deadlocks","waiting_locks"],
  session: ["allowed","denied","last_allowed_epoch"],
});
const number = value => {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^(0|[1-9][0-9]{0,18})$/.test(value) &&
      BigInt(value) <= 9223372036854775807n) return value;
  throw Error("Invalid report field");
};
export function sanitizeOpsReport(report, check, target="rehearsal") {
  if (!["rehearsal","production"].includes(target) || !OPS_CHECKS.includes(check) || report?.target !== target ||
      report.check !== check || !Array.isArray(report.rows) ||
      !Number.isSafeInteger(report.latency_ms) || report.latency_ms < 0 ||
      report.latency_ms > 120000)
    throw Error("Invalid diagnostic report");
  const perSchema = check === "schema" || check === "counts";
  if (report.rows.length !== (perSchema ? 5 : 1)) throw Error("Unexpected report row count");
  const seen = new Set();
  const rows = report.rows.map(row => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw Error("Invalid report row");
    const fields = FIELDS[check];
    return Object.fromEntries(fields.map(field => {
      const value = row[field];
      if (field === "schema" || field === "schema_name") {
        if (!SCHEMAS.has(value) || seen.has(value)) throw Error("Unexpected schema");
        seen.add(value);
        return [field,value];
      }
      return [field,field === "last_allowed_epoch" && value === null ? null : number(value)];
    }));
  });
  return {target,check,latency_ms:report.latency_ms,rows};
}
