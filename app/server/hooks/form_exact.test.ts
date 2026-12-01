// A form is the hook's input contract, so it must judge what the workflow will read: the stored event keeps a whole number
// too large to hold exactly as text.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startIngress } from "../../tests/helpers.ts";

test("a hook form judges a large whole number as the text the workflow will read", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const post = async (type: string, body: string) => {
      const h = app.createHook({ name: `form-${type}-${body.length}`, auth: "none" });
      app.setHookForm(h.id, { title: "t", schema: { type: "object", required: ["id"], properties: { id: { type } } } }, "alice");
      return (await fetch(ing.url + h.url, { method: "POST", headers: { "content-type": "application/json" }, body })).status;
    };
    assert.equal(await post("string", '{"id":12345678901234567891}'), 202);
    assert.equal(await post("integer", '{"id":12345678901234567891}'), 422, "it would reach the workflow as text");
    assert.equal(await post("integer", '{"id":7}'), 202);
    assert.equal(await post("string", '{"id":7}'), 422);
  } finally { await ing.close(); }
});
