// The whole CrowdStrike example wired together against the STAND-IN on this PC: used by the demo and by the test.
// Nothing here talks to CrowdStrike. Built from public docs. Not tested against CrowdStrike.
import { createServer } from "node:http";
import type { RequestListener, Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { createApp } from "../server/app.ts";
import { crowdstrikeFake } from "../packs/fakes/crowdstrike.ts";
import { pullOnce } from "./crowdstrike_pull.ts";

export const STAND_IN_DEVICE = "aaaa1111bbbb2222cccc3333dddd4444";
export function serve(handler: RequestListener, port = 0): Promise<{ url: string; port: number; server: Server }> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => { const p = (server.address() as AddressInfo).port; resolve({ url: `http://127.0.0.1:${p}`, port: p, server }); });
  });
}

/** `app` must be made with allowPrivate (the stand-in is on this PC) and have its ingress served at `ingressUrl`. */
export async function setUpExample(app: ReturnType<typeof createApp>, ingressUrl: string) {
  const clientId = "stand-in-id", clientSecret = "stand-in-secret-not-a-real-key";
  const fake = crowdstrikeFake({
    clientId, clientSecret,
    alerts: [{ composite_id: "standin:ind:aaaa1111:1", created_timestamp: new Date(Date.now() - 60_000).toISOString(), severity: 80, severity_name: "Critical", name: "STAND-IN: ransomware behavior", description: "SIMULATED. Mass file encryption and shadow copy deletion.", device: { device_id: STAND_IN_DEVICE, hostname: "STANDIN-LT-0042" } }],
  });
  const falcon = await serve(fake.handler);
  app.secrets.set("FALCON_CLIENT_ID", clientId);
  app.secrets.set("FALCON_CLIENT_SECRET", clientSecret);
  const configured = app.configurePack("crowdstrike", { config: { base_url: falcon.url }, egress_hosts: [`127.0.0.1:${falcon.port}`] });
  if (configured.errors.length) throw new Error(configured.errors.join("; "));
  const hook = app.createHook({ name: "CrowdStrike alerts (STAND-IN)", auth: "bearer" });
  const installed = app.installTemplate("crowdstrike-alert-containment", { hook_id: hook.id }, "example-setup");
  if (!installed.ok) throw new Error(`install failed: ${installed.error}`);
  const on = app.setWorkflowEnabled(installed.workflow_id, true, "example-setup");
  if (!on.ok) throw new Error(`enable failed: ${on.error} ${JSON.stringify(on.readiness ?? "")}`);
  const pull = () => pullOnce({ baseUrl: falcon.url, clientId, clientSecret, hookUrl: `${ingressUrl}/hook/${hook.id}`, hookSecret: hook.secret!, since: new Date(Date.now() - 3_600_000).toISOString(), allowLocalStandIn: true });
  return { fake, falcon, hook, workflowId: installed.workflow_id, pull };
}
