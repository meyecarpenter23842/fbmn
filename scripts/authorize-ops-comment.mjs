/** Fixed command contract for FBMN OPS issue #131. No shell or arbitrary SQL.
 * This module is a pure authorization/parser layer, not a deployment authorization.
 * Production release still requires the existing CI/Codex and sync gates.
 */
import {parseVpsDbCommand} from "./ops-vps-db-command.mjs";
const REPOSITORY = "meyecarpenter23842/fbmn";
const ISSUE = 131;
const checks = ["health", "schema", "counts", "activity", "session"];
const vps = new Map([
  ["/vps ops preflight", "preflight"],
  ["/vps ops provision", "provision"],
]);
const releases = new Map([
  ["/deploy website production", "website-stage"],
  ["/deploy admin production", "admin-production"],
  ["/deploy admin worker staging", "admin-worker-live"],
  ["/deploy public worker staging", "public-worker-live"],
]);
function parseOpsComment(event, repository) {
  if (repository !== REPOSITORY || event?.repository?.full_name !== REPOSITORY ||
      event.action !== "created" || event.issue?.number !== ISSUE ||
      event.issue?.state !== "open" || event.issue?.pull_request != null)
    throw Error("Invalid OPS event");
  const actor = event.comment?.user;
  if (actor?.type !== "User" || !Number.isSafeInteger(actor.id) || actor.id <= 0 ||
      event.sender?.id !== actor.id ||
      typeof actor.login !== "string" || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(actor.login) ||
      !Number.isSafeInteger(event.comment?.id) || event.comment.id <= 0)
    throw Error("Invalid OPS requester");
  const command = event.comment.body;
  if (typeof command !== "string") throw Error("Invalid OPS command");
  for (const check of checks) {
    if (command === "/db " + check)
      return {kind: "db-read", target: "production", check};
    if (command === "/db rehearsal " + check)
      return {kind: "db-read", target: "rehearsal", check};
  }
  if (vps.has(command)) return {kind:"vps",target:vps.get(command)};
  const dbTarget=parseVpsDbCommand(command);
  if(dbTarget)return {kind:"vps",target:dbTarget};
  if (releases.has(command)) {
    return {kind: "deploy", target: releases.get(command)};
  }
  throw Error("Unsupported OPS command");
}

/** Only current write-level collaborators may operate OPS; no fixed account list.
 * Run on trusted main with a workflow token, never credentials from a comment.
 * GitHub maps maintain to write and triage to read in the effective permission field.
 */
export async function authorizeOpsComment(event, repository, token, fetcher = fetch) {
  const intent = parseOpsComment(event, repository);
  if (typeof token !== "string" || !token) throw Error("Missing OPS permission token");
  const actor = event.comment.user;
  let permission;
  try {
    const response = await fetcher(
      "https://api.github.com/repos/" + REPOSITORY + "/collaborators/" +
      encodeURIComponent(actor.login) + "/permission",
      {
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!response.ok) throw Error("Permission API unavailable");
    permission = await response.json();
  } catch {
    throw Error("Unable to verify current repository permission");
  }
  if (permission?.user?.id !== actor.id ||
      typeof permission.user.login !== "string" ||
      permission.user.login.toLowerCase() !== actor.login.toLowerCase() ||
      !["admin", "write"].includes(permission.permission))
    throw Error("OPS requires current write-level repository access");
  return intent;
}

/** Recheck the live issue and comment, not just the queued created-event payload.
 * Call again immediately before using any DB or deploy credential.
 */
export async function verifyLiveOpsComment(event, repository, token, fetcher = fetch) {
  parseOpsComment(event, repository);
  if (typeof token !== "string" || !token) throw Error("Missing OPS permission token");
  const original = event.comment;
  if (typeof original.created_at !== "string" || !original.created_at ||
      original.updated_at !== original.created_at)
    throw Error("Comment was not an unedited creation");
  async function get(path) {
    try {
      const response = await fetcher("https://api.github.com/repos/" + REPOSITORY + path, {
        headers: {Authorization:"Bearer "+token,Accept:"application/vnd.github+json",
          "X-GitHub-Api-Version":"2022-11-28"},
        redirect:"error",signal:AbortSignal.timeout(10000)
      });
      if (!response.ok) throw Error("Unavailable");
      return await response.json();
    } catch {
      throw Error("Unable to verify live OPS comment or Issue");
    }
  }
  const issue = await get("/issues/" + ISSUE);
  if (issue?.number !== ISSUE || issue.state !== "open" || issue.pull_request != null)
    throw Error("Control Issue closed or invalid");
  const comment = await get("/issues/comments/" + original.id);
  if (comment?.id !== original.id || comment.user?.id !== original.user.id ||
      comment.user?.type !== "User" || typeof comment.user.login !== "string" ||
      comment.user.login.toLowerCase() !== original.user.login.toLowerCase() ||
      comment.body !== original.body ||
      comment.issue_url !== "https://api.github.com/repos/"+REPOSITORY+"/issues/"+ISSUE ||
      comment.created_at !== original.created_at || comment.updated_at !== original.created_at)
    throw Error("Comment deleted, edited or not in control Issue");
}
