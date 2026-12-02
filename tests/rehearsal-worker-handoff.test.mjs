import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read = name => readFileSync(new URL("../"+name,import.meta.url),"utf8");
const config = name => JSON.parse(read("backend/admin-api/wrangler."+name+"-rehearsal.jsonc")
  .split("\n").filter(line=>!line.trimStart().startsWith("//")).join("\n"));
test("retired CEO rehearsal has no live database binding; isolated read-only OPS remains rehearsal-only",()=>{
  for(const [target,name] of [["ceo","fbmn-ceo-db-rehearsal"],["ops","fbmn-db-ops-rehearsal"]]){
    const c=config(target);
    assert.equal(c.name,name);
    assert.equal(c.workers_dev,false);
    assert.equal(c.preview_urls,false);
    assert.deepEqual(c.compatibility_flags,["nodejs_compat"]);
    if(target==="ceo")assert.equal(Object.hasOwn(c,"hyperdrive"),false);
    else assert.deepEqual(c.hyperdrive,[{binding:"OPS_HYPERDRIVE",id:"c315e8bae94a4869acfbe4f49946b498"}]);
    const keys=["name","main","compatibility_date","compatibility_flags","workers_dev","preview_urls","ratelimits"];
    if(target==="ops")keys.push("hyperdrive");
    assert.deepEqual(Object.keys(c).sort(),keys.sort());
  }
});
test("bundle handoff is limited to same-repo PR 132 exact head tree and does not deploy",()=>{
  const ci=read(".github/workflows/ci.yml");
  const s=ci.slice(ci.indexOf("      - name: Publish exact PR 132 rehearsal Worker bundles (no deploy)"),
    ci.indexOf("      - name: Publish audited bundle handoff (reviewed main only; no deploy)"));
  assert.match(s,/github\.event_name == 'pull_request'/);
  assert.match(s,/github\.event\.pull_request\.number == 132/);
  assert.match(s,/github\.event\.pull_request\.head\.repo\.full_name == 'meyecarpenter23842\/fbmn'/);
  assert.match(s,/github\.event\.pull_request\.head\.ref == 'db\/postgresql-vps-migration'/);
  assert.match(s,/git rev-parse HEAD\^2/);
  assert.match(s,/git rev-parse 'HEAD\^\{tree\}'/);
  assert.match(s,/sha256sum/);
  assert.match(s,/gzip -n -c -9/);
  assert.match(s,/_GZIP_B64:/);
  assert.doesNotMatch(s,/\bwrangler\s+deploy\b|secrets\.|CLOUDFLARE_API_TOKEN/);
});
