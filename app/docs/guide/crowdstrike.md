# CrowdStrike, end to end

**Built from public docs. Not tested against CrowdStrike.** Everything here has run only against a stand-in on one PC.

A Falcon endpoint alert reaches SANTO, a case opens, and for severity 60 or higher SANTO asks a person before it
network-contains that one host.

## Try it with the stand-in (no account)

    node --disable-warning=ExperimentalWarning scripts/crowdstrike_demo.ts

It uses a throwaway data folder and one simulated alert. Open the private link it prints, approve the containment, and
the terminal shows what the stand-in received. Ctrl+C deletes the data.

## Connect a real account

Use only an account you are allowed to use for this, with a **test host** you can afford to cut off. Containment is real.

1. In Falcon, create an API client with **Alerts: Read** and **Hosts: Write**. Note your cloud's API address.
2. Start SANTO (`StartSANTO.ps1`) and sign in.
3. **Connect a tool**, choose **Simple token**. Copy the hook secret (shown once) and the hook URL. The last part of the
   URL is the hook id. You can close the window; there is no need to wait for an event there.
4. In the console, save the secrets `FALCON_CLIENT_ID` and `FALCON_CLIENT_SECRET` (SANTO uses them to contain).
5. Open the CrowdStrike pack's settings. Set the base URL to your cloud's address and allow only that host.
6. In the template gallery, install **CrowdStrike alert: contain the host** onto the hook from step 3. It installs
   switched off. Read it, then enable it.
7. In a second window, from the `app` folder:

        powershell -File scripts/crowdstrike-connect.ps1 -HookId <hook id> -BaseUrl https://api.crowdstrike.com

   It asks for the client ID, client secret and hook secret at hidden prompts. It keeps them in memory only. It reads
   alerts every 60 seconds, starting one hour back. `-Once` does a single pass. SANTO needs no inbound connection from
   the internet.
8. Raise a test detection on the test host. Read the approval: it names the host and device id. Approve it only if that
   is your test host.
9. **Check the host in Falcon.** A 202 reply means the request was accepted, not that the host is cut off. Release it in
   Falcon when you are done.

## What has not been confirmed

The request body of the alert-details call, and everything the pack lists as unverified in
[CROWDSTRIKE_SOURCES.md](../../packs/CROWDSTRIKE_SOURCES.md). Trial accounts may not allow API clients or containment.
