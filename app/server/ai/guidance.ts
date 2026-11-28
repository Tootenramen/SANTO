// Hypereducation: what an experienced analyst would check next, per tactic of a fired rule. Static, reviewed text keyed
// by rule id - model output can select WHICH guidance appears (by naming a known rule id) but can never write any of it.
import { ATTACK_RULES, BENIGN_RULES } from "./analyst.ts";

export type Guide = { meaning: string; check: string[]; false_positives: string[] };

export const TACTIC_GUIDE: Record<string, Guide> = {
  "impact": { meaning: "Something is damaging data or availability right now.", check: ["Which hosts show the same activity in the last hour?", "Is the process still running? Isolation is usually urgent.", "Are backups and shadow copies intact?"], false_positives: ["Backup or archive software renaming files in bulk", "Admin cleanup scripts"] },
  "credential-access": { meaning: "Someone may be stealing or guessing credentials.", check: ["Did any attempt succeed? Look for a sign-in right after.", "Which accounts were targeted, and are any privileged?", "Reset or revoke sessions for any account that may be exposed."], false_positives: ["A user with a stale password on a phone", "Security tools that read LSASS legitimately (EDR, backup agents)"] },
  "command-and-control": { meaning: "A host may be talking to attacker infrastructure.", check: ["What process opened the connection?", "Do other hosts contact the same destination?", "Is the destination newly registered or on a threat feed?"], false_positives: ["Software update checks on a fixed interval", "CDN or telemetry endpoints"] },
  "execution": { meaning: "Code ran that deserves a second look.", check: ["What launched it (parent process) and from which user?", "Is the file signed, and is its hash known?", "Did it make network connections or write files after starting?"], false_positives: ["Admin scripts that use encoded PowerShell", "Developer tools"] },
  "exfiltration": { meaning: "Data may be leaving the organization.", check: ["How much data, to where, and is the destination sanctioned?", "Is the user leaving or recently changed role?", "Does the data include regulated or customer information?"], false_positives: ["Approved backups to cloud storage", "Large legitimate reports"] },
  "privilege-escalation": { meaning: "An identity gained more power than before.", check: ["Was there an approved change request?", "Who granted it, and is that actor's session trustworthy?", "What did the new privilege get used for afterwards?"], false_positives: ["Planned onboarding or break-glass procedures"] },
  "persistence": { meaning: "Something set itself up to survive restarts or keep access.", check: ["Who created it, and from which session?", "Is the binary signed and in a normal location?", "Is there a ticket for this change?"], false_positives: ["Software installers and updaters", "IT provisioning"] },
  "defense-evasion": { meaning: "Visibility or protection was reduced.", check: ["Was the change approved, and is logging back on?", "What happened while visibility was off?", "Who made the change and from where?"], false_positives: ["Planned maintenance windows", "Misconfigured deployment pipelines"] },
  "initial-access": { meaning: "Someone may have got in, or tried to.", check: ["Did the sign-in or consent succeed?", "Is the location, device or network usual for this user?", "Ask the user directly through a trusted channel."], false_positives: ["Travel, new devices, corporate VPN egress", "Users on privacy networks by policy"] },
  "collection": { meaning: "Information is being gathered or redirected.", check: ["Where does it go, and is the destination external?", "Who created the rule or collection, and when?", "Has sensitive mail already been forwarded?"], false_positives: ["Holiday cover forwarding to a colleague"] },
  "discovery": { meaning: "Someone is mapping the environment.", check: ["Is the account a known scanner or inventory service?", "Is the host a workstation (unusual) or a management server?", "Did lateral movement follow?"], false_positives: ["Inventory and vulnerability scanners", "IT admin tools"] },
  "lateral-movement": { meaning: "Activity is spreading between systems.", check: ["Which systems were reached, and with which account?", "Is that account normally used on those systems?"], false_positives: ["Patch management and backup servers"] },
  "reconnaissance": { meaning: "Someone outside is probing.", check: ["Did any probe get a successful response?", "Is the source a known scanner?"], false_positives: ["Internet-wide research scanners", "Your own external scans"] },
  "resource-development": { meaning: "Infrastructure that could target you is being prepared.", check: ["Is the domain live, and does it host a login page?", "Can it be reported or blocked at the mail and web gateways?"], false_positives: ["Unrelated businesses with similar names"] },
  "exposure": { meaning: "A weakness exists; this is not proof of compromise.", check: ["Is the asset reachable from the internet?", "Is there a known exploit in use?", "Who owns the fix, and by when?"], false_positives: ["Scanner findings on decommissioned or compensated assets"] },
  "vendor": { meaning: "The sending tool rated this event; that rating is a prior, not a finding.", check: ["Read the tool's own explanation of the rating.", "Look for the underlying activity in the raw event."], false_positives: ["Vendors rate generously; confirm before acting"] },
  "routine": { meaning: "This looks like normal operations.", check: ["Is it expected at this time and from this source?"], false_positives: [] },
};

const RULES = new Map([...ATTACK_RULES, ...BENIGN_RULES].map((r) => [r.id, r]));
const RULE_ID = /\[([a-z0-9-]{2,40})\]/g;

/** Guidance for every KNOWN rule id named in the given claims ("... [cred-dump]"); unknown ids are ignored. One entry per tactic. */
export function nextChecks(claims: string[]): { tactic: string; rules: string[]; guide: Guide }[] {
  const by = new Map<string, Set<string>>();
  for (const c of claims) for (const m of c.matchAll(RULE_ID)) {
    const r = RULES.get(m[1]!);
    if (r && Object.hasOwn(TACTIC_GUIDE, r.tactic)) (by.get(r.tactic) ?? by.set(r.tactic, new Set()).get(r.tactic)!).add(r.id);
  }
  return [...by].slice(0, 8).map(([tactic, ids]) => ({ tactic, rules: [...ids], guide: TACTIC_GUIDE[tactic]! }));
}
