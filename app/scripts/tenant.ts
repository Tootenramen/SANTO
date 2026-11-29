// node --disable-warning=ExperimentalWarning scripts/tenant.ts <list|provision|shred> [id] [--data ./data]
// Operator action for PAR-10 (docs/security/TENANCY.md). A running server serves a new tenant from its first request. After a
// shred, restart it: it stops serving the removed tenant, but holds its app (and on Windows its open database) until then.
import { join, resolve } from "node:path";
import { TenantError, TenantHost } from "../server/security/tenancy.ts";
import { tenantToken } from "../server/tenant_runtime.ts";

const a = process.argv.slice(2);
const di = a.indexOf("--data");
const dataDir = resolve(di >= 0 ? a[di + 1]! : "./data");
if (di >= 0) a.splice(di, 2);
const [cmd, id] = a;
const host = new TenantHost<never>({ root: dataDir, factory: () => { throw new Error("not used"); } });
try {
  if (cmd === "list") console.log(host.list().join("\n") || "(no tenants)");
  else if (cmd === "provision" && id) { const dir = host.provision(id); console.log(`tenant ${id} provisioned at ${dir}\ntoken  ${tenantToken(dir)}   (bootstrap until the first user exists; also in ${join(dir, "api.token")})\nurl    /t/${id}/hook/<hook-id> (ingress), /t/${id}/api/... (admin)`); }
  else if (cmd === "shred" && id) { host.shred(id); console.log(`tenant ${id} shredded (keys first, then the data dir)`); }
  else { console.error("usage: tenant.ts <list|provision|shred> [id] [--data dir]"); process.exit(2); }
} catch (e) { console.error(e instanceof TenantError ? `${e.code}: ${e.message}` : e); process.exit(1); }
