// Claude Code inside SANTO. This runs the person's own, unmodified `claude` program on their own machine and shows the
// conversation in SANTO. It never reads or stores their Claude sign-in. It is a separate process from the SANTO app on
// purpose: this one can change files and run commands, and the app reads text that attackers can write.
// Who may talk to it: this machine only, with the key in the data folder, from its own page. No dependencies.
import { createServer } from "node:http";
import { spawn, execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FILES = { "/": ["index.html", "text/html; charset=utf-8"], "/claude.js": ["ui.js", "text/javascript; charset=utf-8"], "/claude.css": ["ui.css", "text/css; charset=utf-8"] };
const MODES = ["manual", "plan", "acceptEdits"]; // never bypassPermissions
const KEEP_EVENTS = 2000;

/** The child's environment: SANTO's own tokens stay out, an API key must not silently change who is billed, and the
 *  variables of a Claude Code session that happened to start this server are not inherited. */
export function childEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^SANTO_.*(TOKEN|KEY|SECRET)/i.test(k) || /^ANTHROPIC_(API_KEY|AUTH_TOKEN)$/i.test(k)) continue;
    if (/^CLAUDECODE$|^CLAUDE_(CODE_|AGENT_|PID$|EFFORT$)/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const clip = (s, n) => (s.length > n ? s.slice(0, n) + `\n… (${s.length - n} more characters)` : s);

/** One line of `claude --output-format stream-json` -> what the screen shows. */
export function translate(m) {
  if (m.type === "system" && m.subtype === "init") return [{ kind: "init", session: m.session_id, model: m.model }];
  if (m.type === "stream_event" && !m.parent_tool_use_id) {
    const d = m.event?.delta;
    return m.event?.type === "content_block_delta" && d?.type === "text_delta" ? [{ kind: "delta", text: d.text }] : [];
  }
  if (m.type === "assistant" && !m.parent_tool_use_id) return (m.message?.content ?? []).flatMap((b) =>
    b.type === "text" && b.text ? [{ kind: "text", text: b.text }] : b.type === "tool_use" ? [{ kind: "tool", name: b.name, input: clip(JSON.stringify(b.input, null, 2), 4000) }] : []);
  if (m.type === "user" && !m.parent_tool_use_id && Array.isArray(m.message?.content)) return m.message.content.filter((b) => b.type === "tool_result").map((b) =>
    ({ kind: "result", error: !!b.is_error, text: clip(typeof b.content === "string" ? b.content : (b.content ?? []).map((c) => c.text ?? "").join("\n"), 4000) }));
  if (m.type === "result") return [{ kind: "done", ok: !m.is_error && m.subtype === "success", error: m.is_error ? clip(String(m.result ?? m.subtype), 1000) : "", ms: m.duration_ms }];
  return [];
}

export async function startBridge({ port = 4760, dataDir, projectDir, bin = ["claude"], appOrigins = ["http://127.0.0.1:4782"], env = process.env } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const keyFile = join(dataDir, "key");
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("base64url"), { mode: 0o600 });
  const key = readFileSync(keyFile, "utf8").trim();
  const askSecret = randomBytes(32).toString("base64url"); // for approve.mjs only; it cannot answer its own question
  const stateFile = join(dataDir, "session.json"), logFile = join(dataDir, "conversation.jsonl"), mcpFile = join(dataDir, "mcp.json");
  let session = null;
  try { session = JSON.parse(readFileSync(stateFile, "utf8")).session ?? null; } catch { session = null; }
  let events = [], seq = 0;
  try { events = readFileSync(logFile, "utf8").split("\n").filter(Boolean).slice(-KEEP_EVENTS).map((l) => JSON.parse(l)); seq = events.at(-1)?.seq ?? 0; } catch { events = []; }
  let child = null, waiters = [];
  const pending = new Map();
  let listenPort = port;

  const wake = () => { const w = waiters; waiters = []; for (const f of w) f(); };
  function push(e) {
    const row = { seq: ++seq, at: Date.now(), ...e };
    events.push(row);
    if (events.length > KEEP_EVENTS) events.shift();
    if (e.kind !== "delta") appendFileSync(logFile, JSON.stringify(row) + "\n");
    wake();
  }
  function settle(id, behavior, message) {
    const p = pending.get(id);
    if (!p) return false;
    pending.delete(id);
    p.reply({ behavior, message });
    push({ kind: "answered", id, behavior });
    return true;
  }
  const settleAll = (why) => { for (const id of [...pending.keys()]) settle(id, "deny", why); };

  function stop() {
    settleAll("The person stopped this turn.");
    if (!child) return;
    // Windows: the whole tree, so commands Claude Code started stop with it.
    if (process.platform === "win32") execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], () => {});
    else child.kill();
  }

  function send(text, mode) {
    writeFileSync(mcpFile, JSON.stringify({ mcpServers: { santo: { command: process.execPath, args: [join(HERE, "approve.mjs")], env: { SANTO_BRIDGE_PORT: String(listenPort), SANTO_BRIDGE_ASK: askSecret } } } }), { mode: 0o600 });
    const args = [...bin.slice(1), "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
      "--permission-mode", mode, "--permission-prompt-tool", "mcp__santo__approve", "--mcp-config", mcpFile,
      ...(session ? ["--resume", session] : [])];
    // The message goes in on stdin, never on the command line.
    const c = spawn(bin[0], args, { cwd: projectDir, env: { ...childEnv(env), MCP_TOOL_TIMEOUT: "86400000" }, windowsHide: true });
    child = c;
    push({ kind: "you", text });
    let buf = "", err = "", finished = false;
    c.stdout.setEncoding("utf8");
    c.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.session_id && m.session_id !== session && m.type !== "stream_event") { session = m.session_id; writeFileSync(stateFile, JSON.stringify({ session })); }
        for (const e of translate(m)) { if (e.kind === "done") finished = true; push(e); }
      }
    });
    c.stderr.setEncoding("utf8");
    c.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    const end = (why) => {
      if (child !== c) return;
      child = null;
      settleAll("The turn ended.");
      if (!finished) push({ kind: "done", ok: false, error: why });
      push({ kind: "idle" }); // a new event, so a screen that already saw "done" still hears that it may send again
    };
    c.on("error", (e) => end(e.code === "ENOENT" ? "Claude Code was not found. Install it and sign in, then try again." : `Claude Code could not start: ${e.message}`));
    c.on("close", (code) => end(err.trim() || `Claude Code stopped (exit ${code}).`));
    c.stdin.on("error", () => {});
    c.stdin.end(text);
  }

  const state = () => ({ busy: !!child, session, project: projectDir, asks: [...pending].map(([id, p]) => ({ id, tool: p.tool, input: p.input })) });

  const server = createServer(async (req, res) => {
    const frame = appOrigins.join(" ");
    const security = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self' ${frame}` };
    const json = (code, o) => { if (res.writableEnded) return; res.writeHead(code, { "content-type": "application/json", ...security }); res.end(JSON.stringify(o)); };
    const host = `127.0.0.1:${listenPort}`;
    if (req.headers.host !== host) return json(421, { error: "bad_host" }); // DNS rebinding
    let u;
    try { u = new URL(req.url ?? "/", "http://x"); } catch { return json(400, { error: "bad_request" }); }
    if (req.method === "GET" && Object.hasOwn(FILES, u.pathname)) {
      const [f, type] = FILES[u.pathname];
      res.writeHead(200, { "content-type": type, ...security });
      return res.end(readFileSync(join(HERE, f)));
    }
    let body = {};
    if (req.method === "POST") {
      if (req.headers.origin !== undefined && req.headers.origin !== `http://${host}`) return json(403, { error: "cross_origin" });
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return json(415, { error: "json_only" });
    }
    const internal = u.pathname === "/internal/ask";
    // Authenticate before reading a body.
    if (internal ? !same(req.headers["x-santo-ask"] ?? "", askSecret) : !same(String(req.headers.authorization ?? "").replace(/^Bearer /, ""), key)) return json(401, { error: "unauthorized" });
    if (req.method === "POST") {
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > (internal ? 8_000_000 : 262_144)) return json(413, { error: "too_large" }); chunks.push(c); }
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") ?? {}; } catch { return json(400, { error: "bad_json" }); }
    }
    if (internal) {
      if (!child) return json(200, { behavior: "deny", message: "No turn is running." });
      const id = randomBytes(8).toString("hex");
      // The whole input is shown: a person must be able to read all of what they allow.
      const p = { tool: String(body.tool_name), input: JSON.stringify(body.input ?? {}, null, 2), reply: (v) => json(200, v) };
      pending.set(id, p);
      res.on("close", () => { if (pending.delete(id)) wake(); });
      push({ kind: "ask", id, tool: p.tool });
      return;
    }
    if (u.pathname === "/api/events" && req.method === "GET") {
      const after = Number(u.searchParams.get("after") ?? 0) || 0;
      const reply = () => json(200, { events: events.filter((e) => e.seq > after), last: seq, ...state() });
      if (seq !== after) return reply();
      const timer = setTimeout(() => { waiters = waiters.filter((w) => w !== done); reply(); }, 20_000);
      const done = () => { clearTimeout(timer); reply(); };
      waiters.push(done);
      res.on("close", () => { clearTimeout(timer); waiters = waiters.filter((w) => w !== done); });
      return;
    }
    if (u.pathname === "/api/send" && req.method === "POST") {
      const text = typeof body.text === "string" ? body.text.trim() : "";
      const mode = MODES.includes(body.mode) ? body.mode : "manual";
      if (!text) return json(422, { error: "empty_message" });
      if (child) return json(409, { error: "busy" });
      send(text, mode);
      return json(202, { ok: true });
    }
    if (u.pathname === "/api/answer" && req.method === "POST") {
      if (body.behavior !== "allow" && body.behavior !== "deny") return json(422, { error: "behavior_must_be_allow_or_deny" });
      return settle(String(body.id), body.behavior, body.behavior === "deny" ? "The person said no." : "") ? json(200, { ok: true }) : json(404, { error: "no_such_question" });
    }
    if (u.pathname === "/api/stop" && req.method === "POST") { stop(); return json(200, { ok: true }); }
    if (u.pathname === "/api/new" && req.method === "POST") {
      if (child) return json(409, { error: "busy" });
      session = null; events = []; rmSync(stateFile, { force: true }); rmSync(logFile, { force: true });
      push({ kind: "new" });
      return json(200, { ok: true });
    }
    return json(404, { error: "not_found" });
  });
  server.requestTimeout = 0; // a permission question waits for a person
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  listenPort = server.address().port;
  return { port: listenPort, key, url: `http://127.0.0.1:${listenPort}/`, askSecret, close: () => new Promise((r) => { stop(); server.closeAllConnections(); server.close(() => r()); }) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const dataDir = process.env.SANTO_CLAUDE_DATA ?? join(process.env.LOCALAPPDATA ?? join(homedir(), ".local", "share"), "SantoClaude");
  const projectDir = process.env.SANTO_CLAUDE_DIR ?? join(HERE, "..", "..");
  const b = await startBridge({ port: Number(process.env.SANTO_CLAUDE_PORT ?? 4760), dataDir, projectDir });
  console.log(`Claude Code in SANTO: ${b.url}  (project ${projectDir}; key file ${join(dataDir, "key")})`);
}
