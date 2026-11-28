<p align="center"><img src=".github/assets/santo-hero.webp" alt="SANTO, the patron saint of security. Light in. Color out." width="100%"></p>

<p align="center"><b>OPEN SOURCE &nbsp;&middot;&nbsp; PRE-RELEASE &nbsp;&middot;&nbsp; SELF-HOSTED</b><br>
<a href="https://tootenramen.github.io/SANTO/">The SANTO page</a></p>

---

## The app design

**Chosen 2026-11-27: design #1.** One column of work, the jewel on the right, a flowing pearl wave and a floating glass dock.

<p align="center"><img src=".github/assets/design-desktop.png" alt="SANTO app design on a desktop screen: what needs you on the left, the jewel on the right, a pearl wave and a glass dock below" width="100%"></p>

<p align="center"><img src=".github/assets/design-phone.png" alt="The same SANTO design on a phone" width="320"></p>

<sub>Design mockup with sample data. The running app follows this design; the recordings below show it as it is. Open <a href="app/docs/design/winner/santo-design.html"><code>app/docs/design/winner/santo-design.html</code></a> from a local copy to see it move; <b>#1</b> is the chosen one, 2 to 5 are kept for reference.</sub>

## See it working

Recorded from the running app with **made-up data**. CrowdStrike support is built from public docs and **not tested against CrowdStrike**.

### First-time setup and the walkthrough

<p align="center"><img src=".github/assets/walkthrough/santo-walkthrough.gif" alt="First-time setup, then a seven-step walkthrough across the real screens" width="100%"></p>

### SANTO builds it, you approve it

Open a hook. Read a draft, press **Explain this**, try it on a sample (nothing is sent), then approve it. Approving takes a person signed in with their own name and password.

<p align="center"><img src=".github/assets/walkthrough/santo-drafts.gif" alt="A drafted automation is explained, tried on a sample and approved" width="100%"></p>

### ANA, your guide

**Ask ANA** explains the screen from SANTO's own records, with no AI. Her memory (which screens you open) stays in your browser, and you can pause or erase it.

<p align="center"><img src=".github/assets/walkthrough/santo-ana.gif" alt="ANA explains the approvals screen and what approving would do" width="100%"></p>

With a local model connected you can chat with her. The model gets no tools and no event contents, and its answers can be wrong. An order gets a fixed refusal.

<p align="center"><img src=".github/assets/walkthrough/santo-chat.gif" alt="A chat with ANA on a local model, then a refused order" width="100%"></p>

## Patron saint of the *sleepless.* Patron saint of the *relentless.*

Someone is awake right now so the rest of the world can sleep. They hold the line at 3 a.m. They read what nobody else will read and make the calls nobody else can make. SANTO is the patron saint built by them, for them: standing watch, so they never stand alone again.

| | |
|:-:|---|
| **I** | **For the analyst who read the log at 3 a.m.** The breach that never happened makes no headlines. |
| **II** | **For the engineer whose weekend belongs to the on-call phone.** You are not a rotation. You are a person. |
| **III** | **For the CISO who answers for everything.** You carry the risk. SANTO carries the load. |

## The system

| 🟦 OTTO | 🟪 ANA <sub>fka FAST</sub> | 🟨 CECELIA <sub>fka CELIA</sub> | 🟩 POWER |
|---|---|---|---|
| The autonomous build factory that develops SANTO. | The intelligence at your side: learns your environment and gives the next move in plain language. | The strategist: puts the 20% that moves 80% of the outcome at the top. | Build in plain language, dry-run and explained. |

<sub>This describes where SANTO is going. Parts of it are still being built.</sub>

## Choose the output

**Verdict** &nbsp;&middot;&nbsp; **Case** &nbsp;&middot;&nbsp; **Report** &nbsp;&middot;&nbsp; **Action** &nbsp;&middot;&nbsp; **Briefing**

## Autonomy you can defend

| | |
|:-:|---|
| `01` | **Your network.** Self-hosted, with local models. |
| `02` | **AI never acts alone.** SANTO proposes, a human approves, and model output is treated as untrusted. |
| `03` | **On the record.** A hash-chained audit trail. |

> **Where it stands:** pre-release. Use made-up data only. Do not rely on it to dismiss alerts.

## Run it

Needs Windows and Node.js 24.

```powershell
.\StartSANTO.ps1
```

```powershell
.\MissionControl.ps1
```

## Inside

| Path | What |
|---|---|
| [`app/`](app) | the SANTO app: engine, packs, agents, web console |
| [`otto/`](otto) | OTTO, the build factory and Mission Control |
| `index.html`, `assets/` | the public SANTO page |
| `docs/`, `mockups/` | strategy, notes and concept pages |

**Rules:** clean-room (public sources and our own ideas only), AI never acts alone, no secrets in git.

## License

[Apache 2.0](LICENSE). Built by [Gustavo Freitas](https://github.com/Tootenramen).

---

<p align="center"><i>While the world sleeps, SANTO keeps watch.</i></p>
