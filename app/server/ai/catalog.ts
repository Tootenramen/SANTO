// Well-known vendor event names an analyst recognizes on sight. Written from public vendor documentation and general
// SOC practice (AWS CloudTrail API names, Okta System Log event types, Microsoft Entra ID Protection risk types,
// Amazon GuardDuty finding families), NOT from any golden or template case. Matched exactly against the event's
// name-like fields (lower-cased), or as a prefix for finding families ("cryptocurrency:ec2/...").
import type { Severity, Verdict } from "./analyst.ts";

export type CatalogEntry = { tactic: string; label: string; severity: Severity; verdict: Verdict };
const e = (tactic: string, label: string, severity: Severity, verdict: Verdict = "suspicious"): CatalogEntry => ({ tactic, label, severity, verdict });

/** Exact event names (compared lower-cased). */
export const EVENT_NAMES: Record<string, CatalogEntry> = {
  // AWS CloudTrail
  "stoplogging": e("defense-evasion", "CloudTrail logging stopped", "high"),
  "deletetrail": e("defense-evasion", "CloudTrail trail deleted", "high"),
  "updatetrail": e("defense-evasion", "CloudTrail trail changed", "medium"),
  "deleteflowlogs": e("defense-evasion", "VPC flow logs deleted", "high"),
  "deletedetector": e("defense-evasion", "GuardDuty detector deleted", "high"),
  "disablesecurityhub": e("defense-evasion", "Security Hub disabled", "high"),
  "deleteconfigrule": e("defense-evasion", "AWS Config rule deleted", "medium"),
  "stopconfigurationrecorder": e("defense-evasion", "AWS Config recorder stopped", "high"),
  "putbucketpolicy": e("exfiltration", "bucket policy changed", "medium"),
  "putbucketacl": e("exfiltration", "bucket ACL changed", "medium"),
  "deletebucketpublicaccessblock": e("exfiltration", "bucket public-access block removed", "high"),
  "createaccesskey": e("persistence", "IAM access key created", "medium"),
  "createloginprofile": e("persistence", "console password created for an IAM user", "high"),
  "updateloginprofile": e("persistence", "console password changed for an IAM user", "medium"),
  "attachrolepolicy": e("privilege-escalation", "policy attached to a role", "medium"),
  "putuserpolicy": e("privilege-escalation", "inline policy put on a user", "medium"),
  "putrolepolicy": e("privilege-escalation", "inline policy put on a role", "medium"),
  "updateassumerolepolicy": e("persistence", "role trust policy changed", "high"),
  "createuser": e("persistence", "IAM user created", "medium"),
  "authorizesecuritygroupingress": e("defense-evasion", "security group opened for inbound traffic", "medium"),
  "schedulekeydeletion": e("impact", "KMS key scheduled for deletion", "high"),
  "disablekey": e("impact", "KMS key disabled", "high"),
  "getsecretvalue": e("credential-access", "secret value read", "low"),
  "modifyinstanceattribute": e("execution", "instance attribute changed (user data / role)", "medium"),
  // Google Workspace login audit, Okta end-user report
  "suspicious_login": e("initial-access", "sign-in the identity provider flagged as suspicious", "medium"),
  "user.account.report_suspicious_activity_by_enduser": e("initial-access", "a user reported activity on their account as suspicious", "high"),
  // Okta System Log
  "user.session.impersonation.initiate": e("privilege-escalation", "admin impersonated a user", "high"),
  "user.mfa.factor.deactivate": e("defense-evasion", "MFA factor removed", "medium"),
  "user.mfa.factor.reset_all": e("defense-evasion", "all MFA factors reset", "high"),
  "system.api_token.create": e("persistence", "API token created", "medium"),
  "policy.lifecycle.deactivate": e("defense-evasion", "security policy deactivated", "high"),
  "policy.rule.deactivate": e("defense-evasion", "policy rule deactivated", "medium"),
  "user.account.privilege.grant": e("privilege-escalation", "admin privilege granted", "high"),
  "group.privilege.grant": e("privilege-escalation", "admin privilege granted to a group", "high"),
  "security.threat.detected": e("initial-access", "identity provider detected a threat", "high"),
  "user.session.access_admin_app": e("privilege-escalation", "admin console accessed", "low"),
  // Microsoft Entra ID Protection risk event types
  "leakedcredentials": e("credential-access", "credentials found leaked", "high", "malicious"),
  "maliciousipaddress": e("initial-access", "sign-in from a malicious IP", "high", "malicious"),
  "anonymizedipaddress": e("initial-access", "sign-in from an anonymized IP", "medium"),
  "passwordspray": e("credential-access", "password spray", "high"),
  "impossibletravel": e("initial-access", "impossible travel", "high"),
  "unlikelytravel": e("initial-access", "atypical travel", "medium"),
  "unfamiliarfeatures": e("initial-access", "unfamiliar sign-in properties", "medium"),
  "anomaloustoken": e("credential-access", "anomalous token (possible replay)", "high"),
  "tokenissueranomaly": e("credential-access", "token issuer anomaly", "high"),
  "mcassuspiciousinboxmanipulationrules": e("collection", "suspicious inbox manipulation rule", "high"),
  "suspiciousinboxforwarding": e("collection", "suspicious inbox forwarding", "high"),
  "adminconfirmedusercompromised": e("initial-access", "admin confirmed the user is compromised", "critical", "malicious"),
  // Microsoft 365 / Exchange audit operations
  "new-inboxrule": e("collection", "inbox rule created", "low"),
  "set-mailbox": e("collection", "mailbox settings changed", "low"),
  "add-mailboxpermission": e("collection", "mailbox permission granted", "medium"),
  "consent to application.": e("initial-access", "consent granted to an application", "medium"),
};

/** Finding families: a prefix of the finding type (GuardDuty "Family:Resource/Name" and similar). */
export const FINDING_PREFIXES: [string, CatalogEntry][] = [
  ["cryptocurrency:", e("impact", "cryptocurrency mining", "high", "malicious")],
  ["backdoor:", e("command-and-control", "backdoor activity", "critical", "malicious")],
  ["trojan:", e("command-and-control", "trojan activity", "critical", "malicious")],
  ["exfiltration:", e("exfiltration", "exfiltration finding", "high")],
  ["impact:", e("impact", "impact finding", "high")],
  ["unauthorizedaccess:", e("initial-access", "unauthorized access finding", "medium")],
  ["credentialaccess:", e("credential-access", "credential access finding", "high")],
  ["privilegeescalation:", e("privilege-escalation", "privilege escalation finding", "high")],
  ["persistence:", e("persistence", "persistence finding", "medium")],
  ["defenseevasion:", e("defense-evasion", "defense evasion finding", "high")],
  ["stealth:", e("defense-evasion", "stealth finding (logging or monitoring reduced)", "high")],
  ["discovery:", e("discovery", "discovery finding", "medium")],
  ["recon:", e("reconnaissance", "reconnaissance finding", "low")],
  ["pentest:", e("reconnaissance", "penetration-testing tool seen", "medium")],
];

/** Fields that carry an event's name or finding type across vendors (keys normalised: lower-case, no punctuation). */
export const NAME_KEYS = ["eventname", "eventtype", "operation", "operationname", "riskeventtype", "type", "findingtype", "action", "activity", "name"];
