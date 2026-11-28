// Child process for the kill -9 recovery tests (server/engine/queue.test.ts). It builds an app on the given data dir,
// starts runs, prints a marker when a run is provably mid-step, then hangs until the parent kills it.
// node crash_child.ts <dataDir> <packsDir> ai|http [targetUrl]
import { createApp } from "../../app.ts";
import type { AIProvider } from "../../ai/provider.ts";

const [dataDir, packsDir, mode, target] = process.argv.slice(2) as [string, string, string, string | undefined];
const hang: AIProvider = { name: "hang", complete: () => { process.stdout.write("IN_AI\n"); return new Promise(() => {}); } };
const app = createApp({ dataDir, packsDir, allowPrivate: true, ai: hang, maxConcurrent: 1 });
const ingest = (hookId: string, body: unknown) => app.ingress.ingest(app.ingress.hook(hookId)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" });

if (mode === "ai") {
  const gate = app.createHook({ name: "gate", auth: "none" });
  app.saveWorkflow({ id: "gated", name: "gated", trigger: { hook: gate.id }, steps: [{ id: "ask", type: "approval", message: "ok?" }, { id: "done", type: "log", message: "approved" }] });
  ingest(gate.id, { g: 1 });
  await app.engine.idle(); // the gated run is now waiting_approval
  const hook = app.createHook({ name: "alerts", auth: "none" });
  app.saveWorkflow({ id: "triage", name: "triage", trigger: { hook: hook.id }, steps: [
    { id: "one", type: "log", message: "first {{ event.body.n }}" },
    { id: "think", type: "ai", instruction: "Summarize as JSON with summary.", input: "{{ event.body }}" },
    { id: "two", type: "log", message: "second {{ event.body.n }}" },
  ] });
  for (const n of [1, 2, 3]) ingest(hook.id, { n }); // maxConcurrent 1: run 1 hangs in "think", runs 2 and 3 stay queued
} else {
  const hook = app.createHook({ name: "alerts", auth: "none" });
  app.saveWorkflow({ id: "notify", name: "notify", trigger: { hook: hook.id }, steps: [
    { id: "one", type: "log", message: "first" },
    { id: "send", type: "http", method: "POST", url: `${target}/notify`, body: { a: 1 } },
    { id: "two", type: "log", message: "second" },
  ] });
  ingest(hook.id, { a: 1 }); // the parent's mock never answers; it kills this process once the request arrives
}
setInterval(() => {}, 1 << 30);
