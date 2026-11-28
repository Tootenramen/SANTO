// Offline run-receipt check (PAR-5). Needs only Node and the audit PUBLIC key, obtained out of band.
// Usage: node --disable-warning=ExperimentalWarning scripts/verify-receipt.ts <receipt.json> <public-key-base64url>
// Exit 0 = signature valid, 1 = invalid, 2 = usage error.
import { readFileSync } from "node:fs";
import { verifyReceipt } from "../server/store/receipt.ts";

const [file, pub] = process.argv.slice(2);
if (!file || !pub) { console.error("usage: verify-receipt.ts <receipt.json> <public-key-base64url>"); process.exit(2); }
let receipt: unknown;
try { receipt = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.error(`cannot read ${file}: ${(e as Error).message}`); process.exit(2); }
const r = verifyReceipt(receipt, pub);
const x = receipt as { run?: { id?: string; status?: string; workflow_id?: string }; steps?: unknown[] };
console.log(r.ok ? `VALID run ${x.run?.id} (${x.run?.workflow_id}) ${x.run?.status}, ${x.steps?.length ?? 0} steps` : `INVALID: ${r.errors.join("; ")}`);
process.exit(r.ok ? 0 : 1);
