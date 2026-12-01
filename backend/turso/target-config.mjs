export function tursoTargetConfig(env) {
  const url=env.TURSO_DATABASE_URL;
  const authToken=env.TURSO_AUTH_TOKEN;
  if (!url || !authToken) throw new Error("missing_turso_configuration");
  let parsed;
  try { parsed=new URL(url); } catch { throw new Error("invalid_target_url"); }
  if (parsed.protocol!=="libsql:" || !parsed.hostname.startsWith("fbmn-production-") ||
      !parsed.hostname.endsWith(".turso.io") || parsed.username || parsed.password ||
      parsed.search || parsed.hash || (parsed.pathname && parsed.pathname!=="/"))
    throw new Error("unexpected_turso_target");
  return {url,authToken};
}
