# CrowdStrike, end to end

**Built from public docs. Not tested against CrowdStrike.** Everything here has run only against a stand-in on one PC.

A Falcon endpoint alert reaches SANTO, a case opens, and for severity 60 or higher SANTO asks a person before it
network-contains that one host. An alert whose severity cannot be read opens a case marked **NOT judged** and offers no
containment. The workflow does not run for an alert with no alert id or no device id.

## Try it with the stand-in (no account)

    node --disable-warning=ExperimentalWarning scripts/crowdstrike_demo.ts

It uses a throwaway data folder and one simulated alert. Open the private link it prints, approve the containment, and
the terminal shows what the stand-in received. Ctrl+C ends it and deletes the data (read from the script; if a file is
still held, the temporary folder stays). The documentation lane ran this once on 2026-11-29, approving through the admin
API rather than the console: nothing reached the stand-in before the approval, and one `contain` call for the named
device after it. `tests/crowdstrike_example.test.ts` covers the same path.

## Connect a real account

Use only an account you are allowed to use for this, with a **test host** you can afford to cut off. Containment is real.

1. In Falcon, create an API client with **Alerts: Read** and **Hosts: Write**. Note your cloud's API address.
2. Start SANTO (`npm start` in the `app` folder; [self-hosting](selfhost.md)) and sign in. (`StartSANTO.ps1`, in the
   folder above, has one computer's folder path written into it.)
3. **Connect a tool**, choose **Simple token**. Copy the hook secret (shown once) and the hook URL. The last part of the
   URL is the hook id. You can close the window; there is no need to wait for an event there.
4. In the console, save the secrets `FALCON_CLIENT_ID` and `FALCON_CLIENT_SECRET` (SANTO uses them to contain).
5. As an admin, open the CrowdStrike pack's settings. Set the base URL to your cloud's address and allow only that host.
6. In the template gallery, install **CrowdStrike alert: contain the host** onto the hook from step 3. It installs
   switched off. Read it, then enable it.
7. In a second window, from the `app` folder:

        powershell -File scripts/crowdstrike-connect.ps1 -HookId <hook id> -BaseUrl https://api.crowdstrike.com

   It asks for the client ID, client secret and hook secret at hidden prompts. It keeps them in memory only. It reads
   alerts every 60 seconds. `-Once` does a single pass. SANTO needs no inbound connection from the internet.
   - **Where it starts.** The first time, one hour back. After that it resumes from the time saved in
     `data/crowdstrike-pull.json`, which holds no secret. There is one such file whatever the hook or account: delete it
     to start one hour back again, for example after you change either.
   - **The count it prints is of new alerts.** Each pass asks again for alerts at the saved time or later, so the newest
     one is fetched again. SANTO recognises it by its alert id and starts nothing, and the line does not count it
     (fe5b54d; tested with a stand-in).
   - **A very large whole number in an alert is passed on as text.** One beyond 9007199254740991 keeps its digits
     instead of being rounded (bc5b181). Whether CrowdStrike sends any such number is not known.
   - **An alert SANTO refuses.** If SANTO answers `400`, `413` or `422` for one alert (for example, it is larger than
     the hook accepts), the script names it as **NOT delivered** and goes on to the others. The saved time moves past it
     only if something else in that pass was accepted. Once it has, that alert is not asked for again, and the line in
     this window is the only record of it (read from the code and security's review): check it in Falcon. Any other
     failure, such as `401`, `404`, `429` or a server error, stops the pass. What was handed over before the stop is
     kept, so a hook with a low rate limit catches up over later passes and does not start over each time (5f4dd56;
     tested with a stand-in). At a limit of 1 request a minute it still gets no further: each pass first sends the newest
     alert again, which uses the only request.
   - The script sends to `http://127.0.0.1:4781`, SANTO's default listener. If yours is elsewhere, run
     `scripts/crowdstrike_pull.ts` yourself with `--hook` (its first lines say what it needs). It sends the hook secret
     only to this computer or over https, and the CrowdStrike keys only to the CrowdStrike addresses listed in it.
8. Raise a test detection on the test host. Read the approval: it names the host and device id. Approve it only if that
   is your test host.
9. **Check the host in Falcon.** A 202 reply means the request was accepted, not that the host is cut off. Release it in
   Falcon when you are done.

## What has not been confirmed

The request body of the alert-details call, and everything the pack lists as unverified in
[CROWDSTRIKE_SOURCES.md](../../packs/CROWDSTRIKE_SOURCES.md). Trial accounts may not allow API clients or containment.
