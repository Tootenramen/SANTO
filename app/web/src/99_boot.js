// ===== boot =====

async function boot() {
  // who am I and what may I do (older servers without these routes: everything shows, the server still decides)
  try { S.me = await api("GET", "/api/me"); } catch (e) { if (e.status === 401) return; S.me = null; }
  try { S.info = await api("GET", "/api/info"); } catch { S.info = null; }
  layout();
  await refreshCounts();
  firstLaunch();
  startLive();
  render();
}
(function start() {
  applyTheme(store.get("theme", "dark"));
  // a one-time link `#token=<t>` (e.g. printed by the server) logs in and is wiped from the address bar and history
  const m = /^#token=([A-Za-z0-9_-]{8,200})$/.exec(location.hash);
  if (m) { try { sessionStorage.setItem(TOKEN_KEY, m[1]); } catch { /* ignore */ } history.replaceState(null, "", location.pathname + "#/home"); }
  try { S.token = sessionStorage.getItem(TOKEN_KEY); } catch { S.token = null; }
  window.addEventListener("hashchange", () => render());
  document.addEventListener("keydown", onKey);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && S.token) pollLive(); });
  if (S.token) boot(); else showLogin();
})();
