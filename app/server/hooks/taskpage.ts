// PAR-9 end-user task page, served by the INGRESS listener (the only port the outside world can reach). The HTML is a static
// shell with no data in it: the script reads the capability token from the URL fragment (never sent to a server), strips it
// from the address bar, fetches the question with a POST, and renders every untrusted string with textContent. Strict CSP,
// no inline script, no framing, no referrer. Failed token checks are throttled per client address.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { TaskView } from "../store/tasks.ts";
import { parseJsonExact } from "./exact_json.ts";

export type TaskHandlers = {
  view(id: string, token: unknown): TaskView | undefined;
  answer(id: string, token: unknown, answer: unknown): { ok: boolean; error?: string; errors?: string[] };
  /** A hook's public form (PAR-9 start-a-run pages), authenticated like a post to the hook; undefined = nothing to show. */
  formView(hookId: string, headers: IncomingMessage["headers"]): { title: string; description: string; form: unknown } | undefined;
  /** false when this client has failed too often recently; fail() charges one failure. */
  allowed(ip: string): boolean; fail(ip: string): void;
};

const MAX_BODY = 32_768;
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";
const SECURE = { "content-security-policy": CSP, "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "cache-control": "no-store", "cross-origin-resource-policy": "same-origin" };

const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>A question for you</title><link rel="stylesheet" href="/task/app.css"></head>
<body><main id="card" class="card" aria-live="polite"><p class="muted">Loading...</p></main><script src="/task/app.js"></script></body></html>`;

const CSS = `:root{color-scheme:light dark;--bg:#eef3fb;--card:#fff;--ink:#16202e;--muted:#5b6778;--line:#d5deeb;--accent:#2f6fde;--bad:#b42318;--good:#067647}
@media (prefers-color-scheme:dark){:root{--bg:#0f1520;--card:#182131;--ink:#e8edf5;--muted:#9aa7b8;--line:#2b3850;--accent:#7aa7ff;--bad:#ff8a80;--good:#6ee7b7}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:16px}
.card{width:100%;max-width:560px;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:28px;box-shadow:0 8px 30px rgba(20,40,80,.08)}
h1{font-size:1.35rem;margin:0 0 8px}.msg{white-space:pre-wrap;margin:0 0 20px}.muted{color:var(--muted)}
label{display:block;font-weight:600;margin:16px 0 6px}.req{color:var(--bad);margin-left:4px}.hint{font-weight:400;color:var(--muted);font-size:.9rem}
input[type=text],input[type=number],select,textarea{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:transparent;color:inherit;font:inherit}
textarea{min-height:110px;resize:vertical}.check{display:flex;gap:10px;align-items:center;font-weight:600;margin-top:16px}
button{margin-top:24px;width:100%;padding:12px;border:0;border-radius:12px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
button:disabled{opacity:.6;cursor:default}:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.errors{color:var(--bad);margin-top:16px}.done{color:var(--good);font-weight:600}
@media (prefers-reduced-motion:no-preference){button{transition:filter .15s}button:hover{filter:brightness(1.08)}}`;

// Plain DOM, textContent only: titles, messages, labels and errors are untrusted.
const JS = `"use strict";(function(){
var card=document.getElementById("card"),tm=location.pathname.match(/^\\/task\\/(tsk_[a-f0-9]{16})$/),fm=location.pathname.match(/^\\/form\\/(hk_[a-f0-9]{16})$/);
var id=tm?tm[1]:fm?fm[1]:null,tok=(location.hash.match(/[#&]t=([A-Za-z0-9_-]{16,64})/)||[])[1],key=(location.hash.match(/[#&]k=([A-Za-z0-9_-]{16,128})/)||[])[1];
if(location.hash)history.replaceState(null,"",location.pathname);
var hdr={"content-type":"application/json"};if(key)hdr.authorization="Bearer "+key;
function el(t,a,txt){var e=document.createElement(t);if(a)for(var k in a)e.setAttribute(k,a[k]);if(txt!=null)e.textContent=String(txt);return e}
function show(nodes){card.textContent="";nodes.forEach(function(n){card.appendChild(n)})}
function gone(){show([el("h1",null,"This link is no longer valid"),el("p",{"class":"muted"},"It may have expired or already been answered. Nothing else is needed from you.")])}
// A whole number too large to hold goes as the digits typed: Number() would round it to another one.
function typed(v){var n=Number(v),w=/^(-?[0-9]+)([.]0+)?$/.exec(v);return w&&Math.abs(n)>9007199254740991?w[1]:n}
function post(path,body){return fetch(path,{method:"POST",headers:hdr,body:JSON.stringify(body),credentials:"omit",referrerPolicy:"no-referrer"})}
if(!id||(tm&&!tok))return gone();
post(tm?"/task/"+id+"/view":"/form/"+id+"/view",tm?{t:tok}:{}).then(function(r){return r.ok?r.json():null}).then(function(v){
if(!v)return gone();
var props=(v.form&&v.form.properties)||{},req=(v.form&&v.form.required)||[],form=el("form",{novalidate:""}),inputs={};
Object.keys(props).forEach(function(k){var p=props[k]||{},fid="f_"+k,isReq=req.indexOf(k)>=0,input;
 if(p.type==="boolean"){var row=el("label",{"class":"check"});input=el("input",{type:"checkbox",id:fid});row.appendChild(input);row.appendChild(document.createTextNode(p.title||k));form.appendChild(row)}
 else{var lab=el("label",{"for":fid},p.title||k);if(isReq)lab.appendChild(el("span",{"class":"req","aria-hidden":"true"},"*"));if(p.description){lab.appendChild(el("br"));lab.appendChild(el("span",{"class":"hint"},p.description))}form.appendChild(lab);
  if(Array.isArray(p.enum)){input=el("select",{id:fid});if(!isReq)input.appendChild(el("option",{value:""},""));p.enum.forEach(function(o){input.appendChild(el("option",{value:String(o)},o))})}
  else if(p.type==="integer"||p.type==="number"){input=el("input",{type:"number",id:fid,step:p.type==="integer"?"1":"any"});if(p.minimum!=null)input.min=p.minimum;if(p.maximum!=null)input.max=p.maximum}
  else if((p.maxLength||0)>200){input=el("textarea",{id:fid,maxlength:String(p.maxLength)})}
  else{input=el("input",{type:"text",id:fid});if(p.maxLength)input.maxLength=p.maxLength}
  if(isReq)input.setAttribute("aria-required","true");form.appendChild(input)}
 inputs[k]={el:input,p:p}});
var btn=el("button",{type:"submit"},"Send answer"),errs=el("div",{"class":"errors",role:"alert"});form.appendChild(btn);form.appendChild(errs);
form.addEventListener("submit",function(e){e.preventDefault();var ans={};
 Object.keys(inputs).forEach(function(k){var i=inputs[k],t=i.p.type,v;
  if(t==="boolean")v=i.el.checked;else{v=i.el.value;if(v==="")return;if(t==="integer"||t==="number"){v=typed(v)}else if(Array.isArray(i.p.enum)){var m=i.p.enum.filter(function(o){return String(o)===v});v=m.length?m[0]:v}}
  ans[k]=v});
 btn.disabled=true;errs.textContent="";
 (tm?post("/task/"+id,{t:tok,answer:ans}):post("/hook/"+id,ans)).then(function(r){return r.json().then(function(b){return{s:r.status,b:b}},function(){return{s:r.status,b:{}}})}).then(function(x){
  if(x.s===200||x.s===202)return show([el("h1",null,"Thank you"),el("p",{"class":"done"},tm?"Your answer was recorded. You can close this page.":"Your request was received. You can close this page.")]);
  if(x.s===404||x.s===401)return gone();
  if(x.s===429){btn.disabled=false;errs.textContent="Too many requests right now. Please try again in a minute.";return}btn.disabled=false;(x.b.errors||["Please check your answers."]).forEach(function(m){errs.appendChild(el("div",null,m))})
 },function(){btn.disabled=false;errs.textContent="Could not send. Check your connection and try again."})});
show([el("h1",null,v.title),el("p",{"class":"msg"},tm?v.message:v.description),form]);
},gone)})();`;

/** Handles /task/... on the ingress port; returns false when the path is not a task path. */
export async function handleTaskRequest(req: IncomingMessage, res: ServerResponse, path: string, ip: string, h: TaskHandlers): Promise<boolean> {
  if (!path.startsWith("/task/") && !path.startsWith("/form/")) return false;
  const send = (code: number, type: string, body: string) => { res.writeHead(code, { "content-type": type, ...SECURE }); res.end(body); };
  const json = (code: number, obj: unknown) => send(code, "application/json", JSON.stringify(obj));
  if (path.startsWith("/form/")) {
    // Start-a-run form: the page is the same inert shell; it submits to /hook/<id>, where the form is enforced.
    const fm = /^\/form\/(hk_[a-f0-9]{16})(\/view)?$/.exec(path);
    if (fm && !fm[2] && req.method === "GET") return send(200, "text/html; charset=utf-8", HTML), true;
    if (!fm || !fm[2] || req.method !== "POST") return json(404, { error: "not_found" }), true;
    if (!h.allowed(ip)) { res.setHeader("retry-after", "60"); return json(429, { error: "too_many_failures" }), true; }
    req.resume(); // the view needs no body
    const v = h.formView(fm[1]!, req.headers);
    if (!v) { h.fail(ip); return json(404, { error: "not_found" }), true; }
    return json(200, v), true;
  }
  if (req.method === "GET") {
    if (path === "/task/app.js") return send(200, "text/javascript; charset=utf-8", JS), true;
    if (path === "/task/app.css") return send(200, "text/css; charset=utf-8", CSS), true;
    if (/^\/task\/tsk_[a-f0-9]{16}$/.test(path)) return send(200, "text/html; charset=utf-8", HTML), true;
    return json(404, { error: "not_found" }), true;
  }
  const m = /^\/task\/(tsk_[a-f0-9]{16})(\/view)?$/.exec(path);
  if (req.method !== "POST" || !m) return json(404, { error: "not_found" }), true;
  if (!h.allowed(ip)) { res.setHeader("retry-after", "60"); return json(429, { error: "too_many_failures" }), true; }
  if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) return json(415, { error: "json_only" }), true;
  const chunks: Buffer[] = [];
  let n = 0;
  try { for await (const c of req) { n += (c as Buffer).length; if (n > MAX_BODY) { req.destroy(); return json(413, { error: "too_large" }), true; } chunks.push(c as Buffer); } } catch { return json(400, { error: "bad_request" }), true; }
  let body: { t?: unknown; answer?: unknown };
  try { body = parseJsonExact(Buffer.concat(chunks).toString("utf8")) as typeof body; } catch { return json(400, { error: "bad_json" }), true; }
  if (!body || typeof body !== "object") return json(400, { error: "bad_json" }), true;
  if (m[2]) {
    const v = h.view(m[1]!, body.t);
    if (!v) { h.fail(ip); return json(404, { error: "not_found" }), true; }
    return json(200, v), true;
  }
  const r = h.answer(m[1]!, body.t, body.answer);
  if (r.ok) return json(200, { ok: true }), true;
  if (r.error === "not_found") { h.fail(ip); return json(404, { error: "not_found" }), true; }
  return json(422, { error: "invalid", errors: r.errors ?? [] }), true;
}
