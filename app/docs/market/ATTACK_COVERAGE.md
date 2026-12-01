# MITRE ATT&CK coverage of the template gallery

Generated 2026-10-27 (regenerate with `node docs/market/attack_coverage.mjs`) from the `attack` field of `templates/*.json`. The mapping is **our own judgement** of which technique
a template detects or responds to; it is not a MITRE evaluation and claims no detection efficacy. 55 distinct techniques
across 83 templates.

| Technique | Templates |
|---|---|
| [T1003.001](https://attack.mitre.org/techniques/T1003/001/) | [lsass-memory-access](../../templates/lsass-memory-access.json) |
| [T1021.001](https://attack.mitre.org/techniques/T1021/001/) | [lateral-movement-fanout](../../templates/lateral-movement-fanout.json) |
| [T1021.002](https://attack.mitre.org/techniques/T1021/002/) | [lateral-movement-fanout](../../templates/lateral-movement-fanout.json) |
| [T1021.006](https://attack.mitre.org/techniques/T1021/006/) | [lateral-movement-fanout](../../templates/lateral-movement-fanout.json) |
| [T1048](https://attack.mitre.org/techniques/T1048/) | [dns-tunnelling](../../templates/dns-tunnelling.json) |
| [T1052.001](https://attack.mitre.org/techniques/T1052/001/) | [usb-storage-policy](../../templates/usb-storage-policy.json) |
| [T1053.005](https://attack.mitre.org/techniques/T1053/005/) | [persistence-new-service](../../templates/persistence-new-service.json) |
| [T1059.001](https://attack.mitre.org/techniques/T1059/001/) | [office-spawns-shell](../../templates/office-spawns-shell.json) |
| [T1069.002](https://attack.mitre.org/techniques/T1069/002/) | [directory-enumeration](../../templates/directory-enumeration.json) |
| [T1071](https://attack.mitre.org/techniques/T1071/) | [ioc-enrichment](../../templates/ioc-enrichment.json), [ioc-sweep-elastic](../../templates/ioc-sweep-elastic.json), [ioc-two-source-incident](../../templates/ioc-two-source-incident.json) |
| [T1071.001](https://attack.mitre.org/techniques/T1071/001/) | [beaconing-new-domain](../../templates/beaconing-new-domain.json) |
| [T1078](https://attack.mitre.org/techniques/T1078/) | [access-request-requester-check](../../templates/access-request-requester-check.json), [anonymizer-sign-in](../../templates/anonymizer-sign-in.json), [compromised-identity](../../templates/compromised-identity.json), [duo-push-fraud](../../templates/duo-push-fraud.json), [employee-credential-breach](../../templates/employee-credential-breach.json), [employee-offboarding](../../templates/employee-offboarding.json), [entra-risky-user-response](../../templates/entra-risky-user-response.json), [impossible-travel-ask](../../templates/impossible-travel-ask.json), [impossible-travel](../../templates/impossible-travel.json), [offboarding-manager-handover](../../templates/offboarding-manager-handover.json), [stale-account-review](../../templates/stale-account-review.json), [workspace-suspicious-login](../../templates/workspace-suspicious-login.json) |
| [T1078.004](https://attack.mitre.org/techniques/T1078/004/) | [aws-key-exposed](../../templates/aws-key-exposed.json), [cloud-root-login](../../templates/cloud-root-login.json), [guardduty-finding-triage](../../templates/guardduty-finding-triage.json), [service-account-key-misuse](../../templates/service-account-key-misuse.json) |
| [T1087.002](https://attack.mitre.org/techniques/T1087/002/) | [directory-enumeration](../../templates/directory-enumeration.json) |
| [T1090.003](https://attack.mitre.org/techniques/T1090/003/) | [anonymizer-sign-in](../../templates/anonymizer-sign-in.json) |
| [T1098](https://attack.mitre.org/techniques/T1098/) | [new-admin-unticketed](../../templates/new-admin-unticketed.json) |
| [T1098.003](https://attack.mitre.org/techniques/T1098/003/) | [azure-owner-grant](../../templates/azure-owner-grant.json), [cloud-admin-grant](../../templates/cloud-admin-grant.json) |
| [T1098.005](https://attack.mitre.org/techniques/T1098/005/) | [idp-federation-trust-added](../../templates/idp-federation-trust-added.json) |
| [T1110](https://attack.mitre.org/techniques/T1110/) | [password-vault-signin-attack](../../templates/password-vault-signin-attack.json) |
| [T1110.001](https://attack.mitre.org/techniques/T1110/001/) | [brute-force-login](../../templates/brute-force-login.json) |
| [T1110.003](https://attack.mitre.org/techniques/T1110/003/) | [brute-force-login](../../templates/brute-force-login.json) |
| [T1114.003](https://attack.mitre.org/techniques/T1114/003/) | [mailbox-forwarding-rule](../../templates/mailbox-forwarding-rule.json) |
| [T1190](https://attack.mitre.org/techniques/T1190/) | [exposed-asset-vulns](../../templates/exposed-asset-vulns.json), [new-public-ip-exposure](../../templates/new-public-ip-exposure.json), [vulnerability-sla-breach](../../templates/vulnerability-sla-breach.json), [vulnerability-triage](../../templates/vulnerability-triage.json), [waf-block-spike](../../templates/waf-block-spike.json) |
| [T1195.001](https://attack.mitre.org/techniques/T1195/001/) | [dependency-advisory](../../templates/dependency-advisory.json), [snyk-critical-issue](../../templates/snyk-critical-issue.json) |
| [T1204.002](https://attack.mitre.org/techniques/T1204/002/) | [crowdstrike-alert-containment](../../templates/crowdstrike-alert-containment.json), [endpoint-isolation](../../templates/endpoint-isolation.json), [office-spawns-shell](../../templates/office-spawns-shell.json), [sentinelone-threat-containment](../../templates/sentinelone-threat-containment.json) |
| [T1218](https://attack.mitre.org/techniques/T1218/) | [lolbin-download-execute](../../templates/lolbin-download-execute.json) |
| [T1484.002](https://attack.mitre.org/techniques/T1484/002/) | [idp-federation-trust-added](../../templates/idp-federation-trust-added.json) |
| [T1485](https://attack.mitre.org/techniques/T1485/) | [mass-cloud-deletion](../../templates/mass-cloud-deletion.json) |
| [T1486](https://attack.mitre.org/techniques/T1486/) | [ransomware-containment](../../templates/ransomware-containment.json) |
| [T1490](https://attack.mitre.org/techniques/T1490/) | [mass-cloud-deletion](../../templates/mass-cloud-deletion.json) |
| [T1496](https://attack.mitre.org/techniques/T1496/) | [cloud-cryptomining](../../templates/cloud-cryptomining.json) |
| [T1498](https://attack.mitre.org/techniques/T1498/) | [ddos-status-page](../../templates/ddos-status-page.json) |
| [T1528](https://attack.mitre.org/techniques/T1528/) | [oauth-consent-review](../../templates/oauth-consent-review.json) |
| [T1530](https://attack.mitre.org/techniques/T1530/) | [departing-user-download](../../templates/departing-user-download.json), [public-storage-bucket](../../templates/public-storage-bucket.json) |
| [T1543.003](https://attack.mitre.org/techniques/T1543/003/) | [persistence-new-service](../../templates/persistence-new-service.json) |
| [T1546.003](https://attack.mitre.org/techniques/T1546/003/) | [wmi-event-subscription](../../templates/wmi-event-subscription.json) |
| [T1550.001](https://attack.mitre.org/techniques/T1550/001/) | [token-replay](../../templates/token-replay.json) |
| [T1552](https://attack.mitre.org/techniques/T1552/) | [honeytoken-tripped](../../templates/honeytoken-tripped.json) |
| [T1552.001](https://attack.mitre.org/techniques/T1552/001/) | [aws-key-exposed](../../templates/aws-key-exposed.json), [github-secret-leak](../../templates/github-secret-leak.json), [service-account-key-misuse](../../templates/service-account-key-misuse.json) |
| [T1555.003](https://attack.mitre.org/techniques/T1555/003/) | [browser-credential-theft](../../templates/browser-credential-theft.json) |
| [T1558.003](https://attack.mitre.org/techniques/T1558/003/) | [kerberoasting-spike](../../templates/kerberoasting-spike.json) |
| [T1562](https://attack.mitre.org/techniques/T1562/) | [mail-gateway-rule-tampered](../../templates/mail-gateway-rule-tampered.json) |
| [T1562.001](https://attack.mitre.org/techniques/T1562/001/) | [edr-sensor-tampered](../../templates/edr-sensor-tampered.json) |
| [T1562.007](https://attack.mitre.org/techniques/T1562/007/) | [firewall-change-review](../../templates/firewall-change-review.json) |
| [T1562.008](https://attack.mitre.org/techniques/T1562/008/) | [cloud-audit-disabled](../../templates/cloud-audit-disabled.json) |
| [T1566](https://attack.mitre.org/techniques/T1566/) | [phish-reporter-feedback](../../templates/phish-reporter-feedback.json) |
| [T1566.001](https://attack.mitre.org/techniques/T1566/001/) | [m365-phish-quarantine](../../templates/m365-phish-quarantine.json), [phishing-triage](../../templates/phishing-triage.json) |
| [T1566.002](https://attack.mitre.org/techniques/T1566/002/) | [phishing-triage](../../templates/phishing-triage.json), [phishing-url-block](../../templates/phishing-url-block.json) |
| [T1567](https://attack.mitre.org/techniques/T1567/) | [exfil-personal-web-storage](../../templates/exfil-personal-web-storage.json) |
| [T1567.002](https://attack.mitre.org/techniques/T1567/002/) | [dlp-large-upload](../../templates/dlp-large-upload.json) |
| [T1568](https://attack.mitre.org/techniques/T1568/) | [beaconing-new-domain](../../templates/beaconing-new-domain.json) |
| [T1583.001](https://attack.mitre.org/techniques/T1583/001/) | [typosquat-domain](../../templates/typosquat-domain.json) |
| [T1595](https://attack.mitre.org/techniques/T1595/) | [scanner-noise-triage](../../templates/scanner-noise-triage.json), [waf-block-spike](../../templates/waf-block-spike.json) |
| [T1621](https://attack.mitre.org/techniques/T1621/) | [duo-push-fraud](../../templates/duo-push-fraud.json), [mfa-fatigue](../../templates/mfa-fatigue.json) |
| [T1648](https://attack.mitre.org/techniques/T1648/) | [serverless-function-backdoor](../../templates/serverless-function-backdoor.json) |

**Not mapped (by design: governance, operations, intake):** [Access request with two-step approval](../../templates/access-request.json), [AI incident brief, posted after a human reads it](../../templates/ai-incident-brief.json), [Analyst verdict on an alert: record it in Splunk, tell the team about true positives](../../templates/alert-verdict-feedback.json), [Import one row of another tool's export as a case](../../templates/case-import-row.json), [TLS certificate about to expire](../../templates/certificate-expiry.json), [Critical alert from a hostile source: enrich it, then text on-call after approval](../../templates/critical-alert-sms-escalation.json), [Confirmed customer-data incident: brief legal, open a ticket, notify only after approval](../../templates/customer-data-incident-notice.json), [Lost or stolen laptop: lock it remotely](../../templates/lost-device-lock.json), [High-severity code finding: file it where engineers work and say so in chat](../../templates/sast-finding-to-engineering.json), [SIEM alert: page on critical, ticket the rest](../../templates/siem-alert-paging.json), [Employee-reported security concern](../../templates/user-reported-incident.json)

## Gaps
Closed 2026-11-22 (packs cycle 3): T1110 (password-vault-signin-attack, first caller of the onepassword_events pack), T1648 (serverless-function-backdoor), T1204.002 / T1059.001 (office-spawns-shell), T1555.003 (browser-credential-theft), T1218 (lolbin-download-execute), T1546.003 (wmi-event-subscription), T1562 (mail-gateway-rule-tampered), T1567 (exfil-personal-web-storage), T1558.003 (kerberoasting-spike), T1048 (dns-tunnelling), T1071.001 / T1568 (beaconing-new-domain), T1003.001 (lsass-memory-access), T1484.002 / T1098.005 (idp-federation-trust-added), T1485 / T1490 (mass-cloud-deletion).
Closed 2026-10-27 (packs cycle 2): every gap named in the first version now has a template: T1078.004 (cloud-root-login,
service-account-key-misuse), T1550.001 (token-replay), T1114.003 (mailbox-forwarding-rule), T1053.005 / T1543.003
(persistence-new-service), T1562.001 (edr-sensor-tampered), T1562.008 (cloud-audit-disabled), T1021 (lateral-movement-fanout),
T1087.002 / T1069.002 (directory-enumeration), T1496 (cloud-cryptomining).

## Gaps worth templates next
None named. Candidates: none queued; pick from the ATT&CK matrix by what the packs can act on.
