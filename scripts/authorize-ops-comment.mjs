/** Fixed command contract for FBMN OPS issue #131. No shell or arbitrary SQL.
 * This module is a pure authorization/parser layer, not a deployment authorization.
 * Production release still requires the existing CI/Codex and sync gates.
 */
const REPOSITORY = "meyecarpenter23842/fbmn";
const ISSUE = 131;
const OWNERS = new Set([319881287, 289114331]);
const RELEASE_OWNER = 319881287;
const checks = ["health", "schema", "counts", "activity", "session"];
const releases = new Map([
  ["/deploy website production", "website-stage"],
  ["/deploy admin production", "admin-production"],
  ["/deploy admin worker staging", "admin-worker-live"],
  ["/deploy public worker staging", "public-worker-live"],
]);
export function parseOpsComment(event, repository) {
  if (repository !== REPOSITORY || event?.repository?.full_name !== REPOSITORY ||
      event.action !== "created" || event.issue?.number !== ISSUE ||
      event.issue?.state !== "open" || event.issue?.pull_request != null)
    throw Error("Invalid OPS event");
  const actor = event.comment?.user?.id;
  if (!OWNERS.has(actor) || event.sender?.id !== actor ||
      event.comment?.user?.type !== "User" || !Number.isSafeInteger(event.comment?.id))
    throw Error("OPS requester is not authorized");
  const command = event.comment.body;
  if (typeof command !== "string") throw Error("Invalid OPS command");
  for (const check of checks) {
    if (command === "/db " + check)
      return {kind: "db-read", target: "production", check};
    if (command === "/db rehearsal " + check)
      return {kind: "db-read", target: "rehearsal", check};
  }
  if (releases.has(command)) {
    if (actor !== RELEASE_OWNER) throw Error("Release requires development repository Owner");
    return {kind: "deploy", target: releases.get(command)};
  }
  throw Error("Unsupported OPS command");
}
