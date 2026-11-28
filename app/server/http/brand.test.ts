// The console's two brand assets: fixed paths only, strict headers, and single byte ranges for video players.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { request } from "node:http";
import { byteRange } from "./admin.ts";
import { makeApp, startAdmin } from "../../tests/helpers.ts";

test("byteRange: one range or the whole file", () => {
  assert.deepEqual(byteRange("bytes=0-1", 10), [0, 1]);
  assert.deepEqual(byteRange("bytes=4-", 10), [4, 9]);
  assert.deepEqual(byteRange("bytes=4-999", 10), [4, 9]);
  assert.deepEqual(byteRange("bytes=-3", 10), [7, 9]);
  assert.deepEqual(byteRange("bytes=-30", 10), [0, 9]);
  for (const bad of [undefined, "", "bytes=-", "bytes=0-1,3-4", "bytes=5-2", "items=0-1", "bytes=a-b", "bytes=1e3-", `bytes=${"9".repeat(40)}-`]) assert.equal(byteRange(bad, 10), null, String(bad));
  for (const past of ["bytes=10-", "bytes=99-100", "bytes=-0"]) assert.equal(byteRange(past, 10), "unsatisfiable", past);
  assert.equal(byteRange("bytes=-5", 0), "unsatisfiable");
});

/** A raw path, so that dot segments reach the server as written. */
const raw = (base: string, path: string) => new Promise<number>((done, fail) => {
  const u = new URL(base);
  request({ host: u.hostname, port: u.port, path }, (r) => { r.resume(); done(r.statusCode!); }).on("error", fail).end();
});

test("GET /brand/*: the two files only, with the console's headers; ranges answer 206 and 416", async () => {
  const adm = await startAdmin(makeApp(), "t0ken");
  try {
    for (const [name, type] of [["jewel.mp4", "video/mp4"], ["poster.jpg", "image/jpeg"]] as const) {
      const file = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "brand", name);
      const r = await fetch(`${adm.url}/brand/${name}`);
      if (!existsSync(file)) { assert.equal(r.status, 404, name); continue; }
      const bytes = readFileSync(file);
      assert.deepEqual([r.status, r.headers.get("content-type"), r.headers.get("accept-ranges"), r.headers.get("x-content-type-options")], [200, type, "bytes", "nosniff"]);
      assert.match(r.headers.get("content-security-policy") ?? "", /default-src 'none'.*media-src 'self'/);
      assert.ok(Buffer.from(await r.arrayBuffer()).equals(bytes), name);
      const part = await fetch(`${adm.url}/brand/${name}`, { headers: { range: "bytes=2-9" } });
      assert.deepEqual([part.status, part.headers.get("content-range"), part.headers.get("content-length")], [206, `bytes 2-9/${bytes.length}`, "8"]);
      assert.ok(Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(2, 10)));
      const past = await fetch(`${adm.url}/brand/${name}`, { headers: { range: `bytes=${bytes.length}-` } });
      assert.deepEqual([past.status, past.headers.get("content-range")], [416, `bytes */${bytes.length}`]);
    }
    for (const path of ["/brand/", "/brand/other.mp4", "/brand/../index.html", "/brand/..%2f..%2fpackage.json", "/brand/jewel.mp4/..%5c..%5cpackage.json", "/brand/constructor", "/brand/JEWEL.MP4"])
      assert.notEqual(await raw(adm.url, path), 200, path);
  } finally { await adm.close(); }
});
