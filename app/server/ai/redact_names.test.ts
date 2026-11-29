// An email address is hidden whole, however its name is written: a piece left in the clear still names the person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { depseudonymize, pseudonymize } from "./redact.ts";

test("guest sign-in names, apostrophes and letters outside ASCII are hidden whole", () => {
  for (const address of [
    "x.patel_gmail.com#EXT#@corp.onmicrosoft.com", "x.patel_gmail.com#ext#@corp.onmicrosoft.com",
    "o'brien@corp.example", "d'angelo.o'neil@corp.example", "jose.nuñez@corp.example", "åsa@corp.example",
  ]) {
    for (const text of [address, `login by ${address} failed`, JSON.stringify({ upn: address }), JSON.stringify({ line: `a\n${address}\tb` })]) {
      const map = new Map<string, string>();
      const out = pseudonymize(text, "salt", map).text;
      assert.deepEqual([...map.values()], [address], text);
      assert.equal(depseudonymize(out, map), text);
    }
  }
});

test("quotes round an address stay outside it, and a long run of name characters with no address costs little", () => {
  const map = new Map<string, string>();
  assert.match(pseudonymize("user 'r.patel@corp.example' locked", "salt", map).text, /^user '\[EMAIL:[0-9a-f]{8}\]' locked$/);
  assert.deepEqual([...map.values()], ["r.patel@corp.example"]);
  for (const unit of ["a'", "a#EXT#", "ñ'", "a.", "#EXT#@", "a'@"]) {
    const hostile = unit.repeat(Math.ceil(200_000 / unit.length));
    const t0 = performance.now();
    pseudonymize(hostile, "salt");
    assert.ok(performance.now() - t0 < 2000, `${JSON.stringify(unit)} ${Math.round(performance.now() - t0)} ms`);
  }
});
