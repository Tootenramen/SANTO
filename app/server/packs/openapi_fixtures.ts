// SANTO-CORE-2: a local corpus of public-style OpenAPI documents, written by hand for this repo (no vendor text copied, no network).
// GOOD specs must generate a pack that passes the mock proof; BAD specs must be refused with a reason. All hosts are *.example.
type J = Record<string, any>;
const bearer = { b: { type: "http", scheme: "bearer" } };
const obj = (props: J, required: string[] = []) => ({ type: "object", required, properties: props });
const ok = (schema: J) => ({ "200": { description: "ok", content: { "application/json": { schema } } } });
const doc = (title: string, url: string, paths: J, extra: J = {}): J => ({ openapi: "3.0.3", info: { title, version: "1" }, servers: [{ url }], paths, ...extra });

export const GOOD: Record<string, J> = {
  tickets: doc("Tickets API", "https://tickets.example/v2", {
    "/tickets": { get: { security: [{ b: [] }], parameters: [{ name: "status", in: "query", required: true, schema: { type: "string", enum: ["open", "closed"] } }], responses: ok(obj({ count: { type: "integer" }, next: { type: "string" } })) },
      post: { security: [{ b: [] }], requestBody: { content: { "application/json": { schema: obj({ title: { type: "string" }, severity: { type: "integer", minimum: 1 }, tags: { type: "array", items: { type: "string" } } }, ["title"]) } } }, responses: ok(obj({ id: { type: "string" } })) } },
    "/tickets/{id}": { parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], get: { security: [{ b: [] }], responses: ok(obj({ id: { type: "string" }, state: { type: "string" } })) }, delete: { security: [{ b: [] }], responses: { "204": { description: "gone" } } } },
  }, { components: { securitySchemes: bearer } }),
  threatintel: doc("Threat Intel Lookup", "https://ti.example/api", {
    "/indicators/{type}/{value}": { get: { parameters: [{ name: "type", in: "path", required: true, schema: { type: "string" } }, { name: "value", in: "path", required: true, schema: { type: "string" } }], security: [{ k: [] }], responses: ok(obj({ score: { type: "number" }, malicious: { type: "boolean" } })) } },
  }, { components: { securitySchemes: { k: { type: "apiKey", in: "header", name: "X-Api-Key" } } } }),
  querykey: doc("Reputation (query key)", "https://rep.example", {
    "/check": { get: { security: [{ k: [] }], parameters: [{ name: "ip", in: "query", required: true, schema: { type: "string" } }], responses: ok(obj({ verdict: { type: "string" } })) } },
  }, { components: { securitySchemes: { k: { type: "apiKey", in: "query", name: "api_key" } } } }),
  basicauth: doc("Legacy Basic", "https://legacy.example/rest", {
    "/hosts": { get: { security: [{ bb: [] }], responses: ok(obj({ total: { type: "integer" } })) } },
  }, { components: { securitySchemes: { bb: { type: "http", scheme: "basic" } } } }),
  oauth: doc("OAuth API", "https://oauth.example/v1", {
    "/users/{uid}/disable": { post: { parameters: [{ name: "uid", in: "path", required: true, schema: { type: "string" } }], security: [{ o: ["admin"] }], responses: ok(obj({ ok: { type: "boolean" } })) } },
  }, { components: { securitySchemes: { o: { type: "oauth2", flows: { clientCredentials: { tokenUrl: "https://oauth.example/token", scopes: { admin: "x" } } } } } } }),
  noauth: doc("Public status", "https://status.example", { "/status": { get: { responses: ok(obj({ state: { type: "string" } })) } } }),
  refs: doc("Refs everywhere", "https://refs.example/api", {
    "/alerts": { post: { security: [{ b: [] }], requestBody: { $ref: "#/components/requestBodies/NewAlert" }, responses: { "200": { $ref: "#/components/responses/Alert" } } } },
    "/alerts/{aid}": { get: { security: [{ b: [] }], parameters: [{ $ref: "#/components/parameters/Aid" }], responses: { "200": { $ref: "#/components/responses/Alert" } } } },
  }, { components: { securitySchemes: bearer,
    parameters: { Aid: { name: "aid", in: "path", required: true, schema: { type: "string" } } },
    schemas: { Alert: obj({ id: { type: "string" }, level: { type: "string", enum: ["low", "high"] } }, ["id"]), NewAlert: { allOf: [obj({ source: { type: "string" } }), obj({ level: { type: "string", enum: ["low", "high"] } })] } },
    requestBodies: { NewAlert: { content: { "application/json": { schema: { $ref: "#/components/schemas/NewAlert" } } } } },
    responses: { Alert: { description: "ok", content: { "application/json": { schema: { $ref: "#/components/schemas/Alert" } } } } } } }),
  formbody: doc("Form API", "https://forms.example", {
    "/oauth/introspect": { post: { requestBody: { content: { "application/x-www-form-urlencoded": { schema: obj({ token_hint: { type: "string" }, scope: { type: "string" } }) } } }, responses: ok(obj({ active: { type: "boolean" } })) } },
  }),
  servervars: doc("Tenant API", "https://{tenant}.tenant.example/{ver}", { "/me": { get: { security: [{ b: [] }], responses: ok(obj({ name: { type: "string" } })) } } },
    { components: { securitySchemes: bearer }, servers: [{ url: "https://{tenant}.tenant.example/{ver}", variables: { tenant: { default: "acme" }, ver: { default: "v3" } } }] }),
  cyclic: doc("Cyclic schema", "https://cyc.example", {
    "/tree": { post: { security: [{ b: [] }], requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Node" } } } }, responses: ok(obj({ id: { type: "string" } })) } },
  }, { components: { securitySchemes: bearer, schemas: { Node: obj({ name: { type: "string" }, child: { $ref: "#/components/schemas/Node" } }) } } }),
  quoted: doc("Quote in example", "https://q.example", {
    "/note": { put: { security: [{ b: [] }], requestBody: { content: { "application/json": { schema: obj({ text: { type: "string", example: "it's a \"quote\"" } }) } } }, responses: ok(obj({ saved: { type: "boolean" } })) } },
  }, { components: { securitySchemes: bearer } }),
  bigpaths: doc("Many operations", "https://big.example/v1", Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`/res${i}/{id}`, { get: { security: [{ b: [] }], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: ok(obj({ name: { type: "string" } })) } }])), { components: { securitySchemes: bearer } }),
};

/** Whole-document refusals: no pack, a reason that names the problem. */
export const BAD: Record<string, { doc: J | string; reason: RegExp }> = {
  swagger2: { doc: { swagger: "2.0", info: { title: "x", version: "1" }, host: "a.example", paths: {} }, reason: /Swagger/ },
  relative_server: { doc: doc("Rel", "/api", { "/a": { get: { responses: ok({ type: "object" }) } } }), reason: /absolute/ },
  yaml: { doc: "openapi: 3.0.0\ninfo: {}", reason: /not JSON/ },
  cookie_auth: { doc: doc("Cookie", "https://c.example", { "/a": { get: { security: [{ c: [] }], responses: ok({ type: "object" }) } } }, { components: { securitySchemes: { c: { type: "apiKey", in: "cookie", name: "sid" } } } }), reason: /cookie/ },
  literal_key: { doc: doc("Odd key", "https://o.example", { "/a": { get: { security: [{ c: [] }], responses: ok({ type: "object" }) } } }, { components: { securitySchemes: { c: { type: "apiKey", in: "header", name: "X-Tenant" } } } }), reason: /not recognised as a credential/ },
  multipart: { doc: doc("Upload", "https://u.example", { "/up": { post: { requestBody: { content: { "multipart/form-data": { schema: obj({ f: { type: "string", format: "binary" } }) } } }, responses: ok({ type: "object" }) } } }), reason: /multipart/ },
  external_ref: { doc: doc("Ext", "https://e.example", { "/a": { post: { requestBody: { content: { "application/json": { schema: { $ref: "https://evil.example/s.json" } } } }, responses: ok({ type: "object" }) } } }), reason: /external \$ref/ },
};
