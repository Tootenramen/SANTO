// Text from an event, quoted into a chat message, must stay text: whoever fills an app, rule or file name must not be able
// to ping a channel or hide a link's real address in front of the people who answer the alert.
//   slack  Slack's own rule: &, < and > are its control characters, and every mention and labelled link is built from them.
//   any    for any other chat or a webhook of unknown kind. No service's escape syntax is assumed: the tokens are broken
//          instead. < and > become look-alikes, and an invisible space splits a markdown link from its address and a bare
//          @name from its @. An address (name@host) and a bare URL are left exactly as they were.
// Three ticket systems have live syntax of their own, which `any` does not touch. Each format breaks only that:
//   jira        wiki markup: "[" (named links, [~user] mentions), "{" (macros that hide or restyle text), !image!
//   gitlab      `any`, plus a /command at the start of a line, which GitLab may run as a quick action
//   servicenow  [code]...[/code], which a journal field may render as HTML
// Their syntax is from web search summaries of the vendors' documents. None was tried against a live service.
const ZWSP = "\u200b";

const any = (s: string): string => s
  .replace(/</g, "\u2039").replace(/>/g, "\u203a")
  .replace(/\](?=[([])/g, `]${ZWSP}`) // [label](address) and [label][ref]
  // [ref]: address, the definition a "[ref]" elsewhere takes its link from. It may sit in a list or a quote, and its
  // label may span lines or hold an escaped "]", so every "]:" is broken. Not before a digit: that is [::1]:8080.
  .replace(/\]:(?!\d)/g, `]${ZWSP}:`)
  // A bare @name. Only a letter, a number or "_" before the @ makes it an address: some mention readers take any other.
  .replace(/(?<![\p{L}\p{N}_])@(?=[\p{L}\p{N}_])/gu, `@${ZWSP}`)
  // The words that ping everyone are broken even when glued to what is before them ("-@channel"), unless a domain.
  .replace(/@(?=(?:all|channel|here|everyone)(?![\p{L}\p{N}_]|[.-][\p{L}\p{N}]))/giu, `@${ZWSP}`);

export const ESCAPES = {
  slack: (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
  any,
  // Look-alikes, so the text reads the same. "!" only where a second one closes it on the same line, as an image needs.
  jira: (s: string): string => s.replace(/\[/g, "\uff3b").replace(/\{/g, "\uff5b").replace(/!(?=[^\s!=][^!\r\n]*!)/g, "\u01c3"),
  // A quoted value may land at the start of a line, so its own start counts as one. A path (/etc/passwd) is not a command.
  gitlab: (s: string): string => any(s).replace(/(?<![^\r\n])([ \t]*)\/(?=[A-Za-z_]+(?!\S))/g, `$1${ZWSP}/`),
  // The second run of spaces only after a slash: two runs side by side could split one run every way, which cost the square
  // of its length (quality's finding).
  servicenow: (s: string): string => s.replace(/\[(?=\s*(?:\/\s*)?code\b)/gi, `[${ZWSP}`),
} as const;
export type EscapeFormat = keyof typeof ESCAPES;

/** Every string inside a JSON value, keys left alone. */
export function escapeDeep(v: unknown, format: EscapeFormat, depth = 0): unknown {
  if (typeof v === "string") return ESCAPES[format](v);
  if (depth > 100) return "";
  if (Array.isArray(v)) return v.map((x) => escapeDeep(x, format, depth + 1));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, escapeDeep(x, format, depth + 1)]));
  return v;
}

/** A pack's `escape` over an input whose every value is untrusted (an agent's arguments). */
export function escapeFields(input: unknown, fields: Record<string, EscapeFormat>): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, Object.hasOwn(fields, k) ? escapeDeep(v, fields[k]!) : v]));
}
