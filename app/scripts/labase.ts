// `node --disable-warning=ExperimentalWarning scripts/labase.ts doctor [labase|verde] [config.json]`
// Reports whether a local model server (LABASE by default, or VERDE) is configured, reachable, accepts its token, has the
// model, and can complete. Exit 0 only when every step passed. Sends one tiny prompt ("pong"); no event data. The token is
// read from SANTO_LABASE_TOKEN / SANTO_VERDE_TOKEN and never printed.
import { loadLabaseConfig, loadLocalModels, localDoctor } from "../server/ai/labase.ts";

const [cmd, ...rest] = process.argv.slice(2);
const name = rest[0] === "verde" || rest[0] === "labase" ? (rest.shift() as "verde" | "labase") : "labase";
if (cmd !== "doctor" || rest.length > 1) {
  console.error("usage: node scripts/labase.ts doctor [labase|verde] [config.json]");
  process.exit(2);
}
const report = await localDoctor(name, rest[0] ? loadLabaseConfig(rest[0], process.env, name) : loadLocalModels(process.env, { autoDefaults: true }).loads[name]);
for (const s of report.steps) console.log(`${s.ok ? "PASS" : "FAIL"}  ${s.step.padEnd(10)} ${s.detail}${s.ms !== undefined ? `  (${s.ms} ms)` : ""}`);
if (report.models.length) console.log(`models: ${report.models.join(", ")}`);
console.log(`\n${report.ok ? "OK" : "NOT OK"}: ${report.verdict}`);
process.exit(report.ok ? 0 : 1);
