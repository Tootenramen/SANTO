// ===== Claude Code inside SANTO =====
// The conversation is served by its own local process (otto/claude) and framed here. A different origin on purpose:
// nothing this console renders from events can read it or press its buttons.
ROUTES.claude = {
  title: "Claude Code",
  render() {
    const url = S.info && S.info.claude_url;
    if (!url) return h("div", null, pageHead("Claude Code", ""), h("div", { class: "board" }, empty("ai", "Not turned on", "Claude Code inside SANTO runs from its own local program. Start SANTO with StartSANTO.ps1 on a machine where Claude Code is installed and signed in.")));
    return h("div", { class: "claude-page" }, h("h1", { class: "sr-only" }, "Claude Code"),
      h("iframe", { class: "claude-frame", src: "/claude-frame", title: "Claude Code" }));
  },
};
