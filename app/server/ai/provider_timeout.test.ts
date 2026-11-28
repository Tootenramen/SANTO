// The time a model is given is the time its provider was configured with. safeFetch has its own 30 s total deadline, so a
// provider that set only the idle timeout cut every slow local model off at 30 s, whatever its config said.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { AnthropicProvider, OpenAICompatProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";

/** A model server that answers only when told to. */
async function slowServer() {
  let arrived: (r: ServerResponse) => void = () => {};
  const request = new Promise<ServerResponse>((r) => { arrived = r; });
  const server = createServer((req, res) => { req.resume(); req.on("end", () => arrived(res)); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, request, close: () => { server.closeAllConnections(); server.close(); } };
}

const providers: [string, (url: string, timeoutMs: number) => AIProvider, string][] = [
  ["local", (url, timeoutMs) => new OpenAICompatProvider({ model: "m", baseUrl: `${url}/v1`, timeoutMs }),
    JSON.stringify({ model: "m", choices: [{ finish_reason: "stop", message: { content: "late but whole" } }] })],
  ["hosted", (url, timeoutMs) => new AnthropicProvider({ apiKey: "sk-test-not-real", baseUrl: url, allowPrivate: true, timeoutMs }),
    JSON.stringify({ model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "late but whole" }] })],
];

for (const [name, make, answer] of providers) {
  test(`${name}: a reply after 30 s is still taken when the configured timeout is longer, and refused after it`, async () => {
    for (const [wait, outcome] of [[100_000, "late but whole"], [121_000, "timeout"]] as const) {
      const s = await slowServer();
      mock.timers.enable({ apis: ["setTimeout", "Date"] });
      try {
        const call = make(s.url, 120_000).complete({ system: "s", prompt: "p" }).then((c) => c.text, (e: Error) => e.message);
        const res = await s.request;
        mock.timers.tick(wait);
        if (!res.destroyed) { res.writeHead(200, { "content-type": "application/json" }); res.end(answer); }
        assert.equal(await call, outcome, `after ${wait} ms`);
      } finally { mock.timers.reset(); s.close(); }
    }
  });
}
