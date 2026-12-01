// GitHub offers two content types for a webhook. With the form one the event is text inside a field named "payload",
// which these templates do not read, so every lab that sets up a GitHub webhook has to say which one to choose.
// This file does not require the form delivery to start nothing: the listener may learn to open it.
// The two options are from GitHub's documentation as web search showed it; no GitHub delivery was received.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

type Loaded = Template & { lab: string[] };
const github = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()
  .map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as Loaded)
  .filter((t) => t.lab.some((step) => step.includes("auth mode 'github'")));

test("the templates whose lab sets up a GitHub webhook are these", () => {
  assert.deepEqual(github.map((t) => t.id), ["dependency-advisory", "github-secret-leak"]);
});

for (const t of github) {
  test(`${t.id}: the lab says to choose JSON, and the event sent as JSON starts the template`, async () => {
    assert.equal(t.lab.filter((step) => /set Content type to application\/json\./.test(step)).length, 1);
    assert.notEqual(await outcome(t, t.fixtures[0]!, t.fixtures[0]!.event), "no run");
  });
}
