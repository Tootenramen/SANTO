import { Component, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

const CHUNK_RE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;

/**
 * Keeps one broken view from blanking the whole app. A failed chunk load means the UI was rebuilt while this
 * tab was open: reload once automatically (guarded so it can never loop), otherwise offer a button.
 */
export class ViewBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  componentDidCatch(error: Error) {
    if (CHUNK_RE.test(error.message)) {
      try {
        const last = Number(sessionStorage.getItem('ottomc.chunkReload') || 0);
        if (Date.now() - last > 30_000) { sessionStorage.setItem('ottomc.chunkReload', String(Date.now())); window.location.reload(); }
      } catch { /* storage blocked: fall back to the button */ }
    }
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    const updated = CHUNK_RE.test(e.message);
    return (
      <div role="alert" className="panel p-6 max-w-xl mx-auto mt-10 text-center space-y-3">
        <div className="text-[15px] font-semibold">{updated ? 'Mission Control was updated' : 'This view hit an error'}</div>
        <p className="text-[13px] text-muted">{updated ? 'A newer build is available. Reload to load it — nothing you entered is lost; it is saved on the server.' : e.message}</p>
        <button type="button" onClick={() => window.location.reload()} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-accent text-accent-fg text-[13px] font-medium cursor-pointer">
          <RefreshCw className="size-3.5" aria-hidden />Reload
        </button>
      </div>
    );
  }
}
