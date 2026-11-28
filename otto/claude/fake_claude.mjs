// A stand-in for `claude` in tests: it reports how it was started, then asks permission the way the real one does,
// through the MCP server named in --mcp-config.
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const argv = process.argv.slice(2);
let text = "";
for await (const c of process.stdin) text += c;
const cfg = JSON.parse(readFileSync(argv[argv.indexOf("--mcp-config") + 1], "utf8")).mcpServers.santo;
out({ type: "system", subtype: "init", session_id: "sess-1", model: "fake" });
const mcp = spawn(cfg.command, cfg.args, { env: { ...process.env, ...cfg.env }, stdio: ["pipe", "pipe", "inherit"] });
const replies = createInterface({ input: mcp.stdout })[Symbol.asyncIterator]();
const rpc = async (id, method, params) => { mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); return JSON.parse((await replies.next()).value).result; };
await rpc(1, "initialize", {});
const r = await rpc(2, "tools/call", { name: "approve", arguments: { tool_name: "Bash", input: { command: "echo " + text } } });
const secretsSeen = Object.keys(process.env).filter((k) => /^SANTO_.*TOKEN|^ANTHROPIC_API_KEY$|^CLAUDECODE$/.test(k));
out({ type: "assistant", message: { content: [{ type: "text", text: JSON.stringify({ argv, text, verdict: JSON.parse(r.content[0].text), secretsSeen }) }] } });
out({ type: "result", subtype: "success", is_error: false, session_id: "sess-1" });
mcp.kill();
