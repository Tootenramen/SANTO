// ===== Words in a dialog that promise what the server will do. web/dialog_claims.test.ts holds each to the real server =====

// A form also closes the hook: while it is on, any other body is refused. Turning it off therefore opens the hook up.
// A paused hook accepts nothing and serves no form page, so the same press changes only what happens when it is turned on.
function formOffWords(auth, on) {
  const who = auth === "bearer" ? "from anyone who holds its key" : "from anyone who has its address, because it has no authentication";
  const any = `it accepts any body again, not only the form's fields, ${who}`;
  return `${on ? `The public page stops working. The hook stays on, and without the form ${any}. To stop it accepting anything, pause the hook.`
    : `The hook is paused, so it accepts nothing now. When it is turned on again without the form, ${any}.`} Events already received are kept.`;
}
const MERGE_WORDS = "Its evidence and run links are added to the other case, which takes the higher of the two severities. Its comments and timeline stay here, and this case becomes read-only. This cannot be undone from the console.";
// The gate judges a request by the one grant it names, and a rule may allow an action with no grant at all. So revoking
// ends this grant; it does not promise that its holder can no longer do the thing.
function grantRevokeWords(g) {
  return `From the next request on, the gate refuses one from ${g.proposer} that relies on this grant (${g.action} on ${g.resource}). It ends only this grant: another live grant, or a policy rule that allows the action without one, still applies. What the gate already allowed is not undone.`;
}
