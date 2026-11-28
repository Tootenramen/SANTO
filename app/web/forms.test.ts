// The two form editors (a hook's public form; an approval or "Ask a person" step) show less than a schema can say.
// Saving from them must keep what they cannot show. Also: a choice list with no choices is flagged before it is saved.
//   node --disable-warning=ExperimentalWarning --test web/forms.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { checkSchema, validate } from "../server/packs/schema.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "30_hooks.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const formKind"), to = src.indexOf("// A public form page (/form/<hook>)");
type Row = { k: string; t: string; req: boolean; opts?: string; def?: Record<string, unknown> };
const { builderField, hookField, formSchema } = vm.runInNewContext(`${src.slice(from, to)}\n({ builderField, hookField, formSchema })`) as {
  builderField: (r: Row) => Record<string, unknown>; hookField: (r: Row) => Record<string, unknown>;
  formSchema: (prior: unknown, rows: Row[], field: (r: Row) => unknown) => Record<string, unknown>;
};
// values come back from another realm: compare them as plain data
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

test("re-saving a hook form keeps choices, limits, titles and top-level keys it does not show", () => {
  const prior = { type: "object", additionalProperties: false, title: "Report", required: ["sev"], properties: {
    sev: { type: "string", enum: ["low", "high"], title: "How bad" }, mail: { type: "string", format: "email", maxLength: 200 }, n: { type: "integer", minimum: 1 } } };
  const rows: Row[] = [{ k: "sev", t: "string", req: true, def: prior.properties.sev }, { k: "email", t: "string", req: false, def: prior.properties.mail }, { k: "n", t: "number", req: true, def: prior.properties.n }];
  assert.deepEqual(plain(formSchema(prior, rows, hookField)), { type: "object", additionalProperties: false, title: "Report", required: ["sev", "n"],
    properties: { sev: prior.properties.sev, email: prior.properties.mail, n: prior.properties.n } });
});

test("changing a hook field's type starts it afresh; a new text field is length-limited", () => {
  assert.deepEqual(plain(hookField({ k: "a", t: "boolean", req: false, def: { type: "string", enum: ["x"] } })), { type: "boolean" });
  assert.deepEqual(plain(hookField({ k: "a", t: "string", req: false })), { type: "string", maxLength: 1000 });
});

test("the step builder keeps untouched choices exactly and rewrites edited ones", () => {
  const def = { type: "number", enum: [1, 2], title: "Level" };
  assert.deepEqual(plain(builderField({ k: "l", t: "enum", req: true, opts: "1, 2", def })), def);
  assert.deepEqual(plain(builderField({ k: "l", t: "enum", req: true, opts: "1, 2, three", def })), { type: "string", enum: ["1", "2", "three"], title: "Level" });
  const text = { type: "string", maxLength: 40, description: "why" };
  assert.deepEqual(plain(builderField({ k: "why", t: "string", req: true, def: text })), text);
  // text turned into a list drops nothing it should keep and takes none of the text limits
  assert.deepEqual(plain(builderField({ k: "why", t: "enum", req: true, opts: "a,b", def: text })), { type: "string", enum: ["a", "b"] });
  assert.deepEqual(plain(builderField({ k: "why", t: "string", req: true, opts: "", def: { type: "string", enum: ["a"] } })), { type: "string" });
});

test("why the builder flags an empty choice list: the server accepts it and then no answer is valid", () => {
  const schema = formSchema(undefined, [{ k: "pick", t: "enum", req: true, opts: " , " }], builderField) as never;
  assert.deepEqual(checkSchema(schema), []);
  assert.equal(validate({ pick: "anything" }, schema).length, 1);
  const wf = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "50_workflows.js"), "utf8");
  assert.match(wf, /with no choices, so nobody could answer it/);
});
