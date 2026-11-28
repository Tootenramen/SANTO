// The permission tool Claude Code calls (--permission-prompt-tool) before anything that needs a yes. It is a stdio MCP
// server with one tool. It decides nothing: it asks the bridge, the bridge shows a person Allow / Deny, and any failure
// (bridge gone, bad reply, timeout) is a deny. No dependencies.
import { createInterface } from "node:readline";
import { request } from "node:http";

const { SANTO_BRIDGE_PORT: port, SANTO_BRIDGE_ASK: secret } = process.env;
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");

// node:http, not fetch: a person may take longer to answer than fetch is willing to wait for response headers.
function ask(body) {
  return new Promise((resolve) => {
    const deny = (why) => resolve({ behavior: "deny", message: why });
    const data = Buffer.from(JSON.stringify(body));
    const r = request({ host: "127.0.0.1", port, method: "POST", path: "/internal/ask", headers: { "content-type": "application/json", "content-length": data.length, "x-santo-ask": secret } }, (res) => {
      let s = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (s += c));
      res.on("end", () => {
        try {
          const j = JSON.parse(s);
          if (res.statusCode === 200 && j.behavior === "allow") resolve({ behavior: "allow", updatedInput: body.input });
          else deny(typeof j.message === "string" ? j.message : "SANTO did not allow this.");
        } catch { deny("SANTO sent no readable answer, so this is denied."); }
      });
    });
    r.on("error", () => deny("SANTO could not be asked, so this is denied."));
    r.end(data);
  });
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return; // notifications need no reply
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "santo", version: "1" } } });
  else if (m.method === "tools/list") send({ id: m.id, result: { tools: [{ name: "approve", description: "Ask the person using SANTO whether a tool call may run.", inputSchema: { type: "object", properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } }, required: ["tool_name", "input"] } }] } });
  else if (m.method === "tools/call") {
    const a = m.params?.arguments ?? {};
    const verdict = await ask({ tool_name: String(a.tool_name ?? ""), input: a.input ?? {} });
    send({ id: m.id, result: { content: [{ type: "text", text: JSON.stringify(verdict) }] } });
  } else if (m.method === "ping") send({ id: m.id, result: {} });
  else send({ id: m.id, error: { code: -32601, message: "method not found" } });
});
