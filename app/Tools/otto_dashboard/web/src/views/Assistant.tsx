import { useCallback, useEffect, useRef, useState } from 'react';
import { Orb, type OrbState } from 'orb-ui';
import { Volume2, Square, Sparkles, ShieldCheck, Eye, Lightbulb, HelpCircle, Link2, Radio, Loader2, Megaphone } from 'lucide-react';
import { Conversation, ConversationContent, ConversationEmptyState } from '@/components/ai-elements/conversation';
import { Message, MessageContent } from '@/components/ai-elements/message';
import { PromptInput, PromptInputBody, PromptInputTextarea, PromptInputFooter, PromptInputSubmit } from '@/components/ai-elements/prompt-input';
import { Suggestions, Suggestion } from '@/components/ai-elements/suggestion';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { api } from '../lib/api';
import { useApi, useRoute, useLocalStorage } from '../lib/hooks';
import { Badge, Button, PageHeader, Segmented, Time, cx, useToast, Tip } from '../components/ui';

interface Cite { kind: string; ref: string; label: string; link: string }
interface Segment { id: string; kind: string; text: string; heat: string | null; cites: Cite[]; tone: 'neutral' | 'good' | 'bad' | 'attention' }
interface Script { generatedAt: string; nightly: string | null; segments: Segment[]; basis: string }
interface Clip { segmentId: string; speaker: 'calm' | 'translator'; text: string; audio: string }
interface Claim { text: string; cites: string[]; uncited?: boolean }
interface Evidence { id: string; kind: string; ref: string; label: string; at: string | null; text: string; link: string }
interface Answer { question: string; intent: string; provider: string; timeRange: { from: string | null; to: string | null; note: string }; facts: Claim[]; hypotheses: Claim[]; recommendations: Claim[]; gaps: string[]; evidence: Evidence[]; costUsd: number; note: string }

const SUGGESTIONS = ['What did we accomplish today?', 'What changed since the last GREEN nightly?', 'What decisions are waiting on me?', 'What should I do next?', 'Give me a handoff for my next session', 'What was OTTO doing before she stopped?'];
type Theme = 'cloud' | 'circle' | 'radial' | 'bars';
/** "piper:en_GB-alan-medium" -> "Alan · British · neural"; Windows voices keep their names. */
function voiceLabel(v: string): string {
  const m = /^piper:(\w\w)_(\w\w)-([\w]+)-(\w+)$/.exec(v);
  if (!m) return `${v} · Windows`;
  const accent = { GB: 'British', US: 'American' }[m[2]] ?? m[2];
  return `${m[3].charAt(0).toUpperCase()}${m[3].slice(1)} · ${accent} · neural (${m[4]})`;
}
type Style = 'jarvis' | 'translator';
type Persona = 'luther' | 'hype';
const PERSONA_NOTE: Record<Persona, string> = {
  luther: "Every line opens on the fact, lights the fuse, then goes off: original lines in the spirit of Luther, the Anger Translator.",
  hype: 'A stage hype man calling your stats like it is a show: fact, build, crowd moment.',
};

export default function Assistant() {
  const route = useRoute();
  const toast = useToast();
  const { data: voicesData } = useApi<{ voices: string[]; engine: string }>('/api/briefing/voices');
  const [persona, setPersona] = useLocalStorage<Persona>('ottomc.briefPersona', 'luther');
  const { data: preview, reload: reloadScript } = useApi<Script>(`/api/briefing?persona=${persona}`, { refreshOn: ['ingest', 'git'], debounceMs: 5000 });
  // Briefings are delivered by the Anger Translator only (the DIRECTOR's call, 2026-09-14): there is no calm voice.
  const style: Style = 'translator';
  const [hotVoice, setHotVoice] = useLocalStorage<string>('ottomc.voiceTranslator.v2', 'piper:en_US-joe-medium');
  const [rate, setRate] = useLocalStorage<number>('ottomc.voiceRate', 0);
  const [theme, setTheme] = useLocalStorage<Theme>('ottomc.orbTheme', 'cloud');
  const [orbState, setOrbState] = useState<OrbState>('idle');
  const [volume, setVolume] = useState(0);
  const [script, setScript] = useState<Script | null>(null);
  const [current, setCurrent] = useState<{ segmentId: string; speaker: string } | null>(null);
  const [progress, setProgress] = useState<{ i: number; n: number } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ctxRef = useRef<{ ac: AudioContext; raf: number } | null>(null);
  const stopRef = useRef(false);
  const gainRef = useRef(4.5);

  useEffect(() => {
    if (!voicesData?.voices.length) return;
    if (!voicesData.voices.includes(hotVoice)) setHotVoice(voicesData.voices.find((v) => /joe/.test(v)) ?? voicesData.voices.find((v) => /David/.test(v)) ?? voicesData.voices[0]);
  }, [voicesData]);

  // Real loudness -> orb: an AnalyserNode on the playing element, RMS smoothed per animation frame.
  const ensureAudioGraph = useCallback(() => {
    if (ctxRef.current) { void ctxRef.current.ac.resume(); return; }
    const el = audioRef.current!;
    const ac = new AudioContext();
    const src = ac.createMediaElementSource(el);
    const analyser = ac.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    analyser.connect(ac.destination);
    const buf = new Uint8Array(analyser.fftSize);
    let smooth = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      smooth = smooth * 0.7 + Math.min(1, Math.sqrt(sum / buf.length) * gainRef.current) * 0.3;
      setVolume(smooth);
      ctxRef.current!.raf = requestAnimationFrame(tick);
    };
    ctxRef.current = { ac, raf: requestAnimationFrame(tick) };
  }, []);
  useEffect(() => () => { if (ctxRef.current) { cancelAnimationFrame(ctxRef.current.raf); void ctxRef.current.ac.close(); } }, []);

  const stop = useCallback(() => { stopRef.current = true; audioRef.current?.pause(); setOrbState('idle'); setCurrent(null); setProgress(null); }, []);

  const brief = useCallback(async () => {
    stopRef.current = false;
    ensureAudioGraph();
    setOrbState('thinking');
    try {
      const r = await api.post<{ script: Script; audio: Clip[] }>('/api/briefing/render', { style, persona, voice: hotVoice, translatorVoice: hotVoice, rate });
      setScript(r.script);
      const el = audioRef.current!;
      for (let i = 0; i < r.audio.length; i++) {
        if (stopRef.current) break;
        const clip = r.audio[i];
        setCurrent({ segmentId: clip.segmentId, speaker: clip.speaker });
        setProgress({ i: i + 1, n: r.audio.length });
        gainRef.current = clip.speaker === 'translator' ? 6 : 4.5; // the translator makes the orb flare harder
        setOrbState('speaking');
        el.src = `/api/briefing/audio/${clip.audio}`;
        await el.play();
        await new Promise<void>((resolve) => { const done = () => { el.removeEventListener('ended', done); el.removeEventListener('pause', done); resolve(); }; el.addEventListener('ended', done); el.addEventListener('pause', done); });
        if (!stopRef.current) { setOrbState('listening'); await new Promise((res) => setTimeout(res, r.audio[i + 1]?.segmentId === clip.segmentId ? 60 : 340)); } // phrases of one rant run together
      }
    } catch (e) {
      setOrbState('error');
      toast({ tone: 'err', text: (e as Error).name === 'NotAllowedError' ? 'The browser blocked audio until you click. Press "Brief me" again.' : (e as Error).message });
      return;
    }
    if (!stopRef.current) { setOrbState('idle'); setCurrent(null); setProgress(null); }
  }, [style, persona, hotVoice, rate, ensureAudioGraph, toast]);

  // Arriving from Overview's "Brief me" button: that click is the user gesture that allows audio.
  useEffect(() => { if (route.params.get('brief') === '1' && voicesData?.voices.length) void brief(); }, [voicesData]);

  const shown = script ?? preview;
  const speaking = orbState === 'speaking' || orbState === 'thinking' || orbState === 'listening';
  const translatorOn = style === 'translator';
  return (
    <div className="space-y-5">
      <PageHeader title="JARVIS" subtitle="Briefings delivered by the Anger Translator, grounded in collected evidence. Facts cite their source; hypotheses and recommendations are labelled; gaps are admitted." />
      <audio ref={audioRef} preload="auto" className="hidden" />

      <div className="grid gap-5 xl:grid-cols-[minmax(360px,0.9fr)_minmax(0,1.1fr)]">
        <section aria-label="Voice briefing" className="report-card overflow-hidden flex flex-col" style={{ background: `radial-gradient(circle at 50% 34%, ${translatorOn && current?.speaker === 'translator' ? 'color-mix(in srgb, var(--err) 18%, transparent)' : 'var(--chart-wash)'}, transparent 42%), var(--card-glow), var(--surface)` }}>
          <header className="flex items-center justify-between px-5 h-12 border-b hairline">
            <span className="text-[12.5px] font-semibold">Last night's build</span>
            <span className="inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.12em] text-subtle mono"><span className={cx('size-1.5 rounded-full', speaking ? 'bg-[var(--chart)] live-dot' : 'bg-line-strong')} aria-hidden />{voicesData?.engine ?? 'local speech'}</span>
          </header>
          <div className="flex flex-col items-center justify-center py-8 px-5 min-h-[340px]">
            <Orb theme={theme} state={orbState} signal={{ state: orbState, outputVolume: volume, inputVolume: 0 }} size={250} interactive={false} role="img" aria-label={`JARVIS is ${orbState}`} />
            <div className="flex items-center gap-2 mt-5" aria-live="polite">
              <span className="rounded-full border hairline bg-hover px-3 py-1.5 text-[10px] uppercase tracking-wider text-muted mono min-w-[84px] text-center">{current?.speaker === 'translator' ? 'translating' : orbState}</span>
              <span className="rounded-full border hairline bg-hover px-3 py-1.5 text-[10px] text-muted mono tnum min-w-[52px] text-center">{volume.toFixed(2)}</span>
              {progress && <span className="rounded-full border hairline bg-hover px-3 py-1.5 text-[10px] text-muted mono tnum">{progress.i}/{progress.n}</span>}
            </div>
            <div className="flex gap-2 mt-6">
              {speaking ? <Button variant="secondary" icon={<Square className="size-3.5" />} onClick={stop}>Stop</Button>
                : <Button variant="primary" icon={translatorOn ? <Megaphone className="size-4" /> : <Volume2 className="size-4" />} onClick={() => void brief()} disabledReason={voicesData && !voicesData.voices.length ? 'no Windows voices installed' : null}>Brief me</Button>}
            </div>
          </div>
          <div className="border-t hairline px-5 py-4 space-y-4 bg-bg-elev/40">
            <div>
              <Segmented label="Translator persona" value={persona} onChange={(p) => { setPersona(p); setScript(null); }} options={[{ value: 'luther', label: 'Luther' }, { value: 'hype', label: 'Hype man' }]} />
              <p className="text-[13px] text-muted mt-2">{PERSONA_NOTE[persona]} Same evidence, no cloned voices.</p>
            </div>
            <label className="block space-y-1.5"><span className="block text-[12.5px] font-medium">Translator voice</span>
              <select value={hotVoice} onChange={(e) => setHotVoice(e.target.value)} className="h-9 rounded-[14px] bg-bg border border-fg px-3 text-[13px] w-full">{voicesData?.voices.map((v) => <option key={v} value={v}>{voiceLabel(v)}</option>)}</select></label>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] items-end">
              <label className="flex items-center gap-2 text-[12px] text-muted">Pace <input type="range" min={-3} max={3} step={1} value={rate} onChange={(e) => setRate(Number(e.target.value))} className="flex-1 accent-[var(--chart)]" aria-label="Speaking pace" /><span className="tnum w-6 text-right">{rate > 0 ? `+${rate}` : rate}</span></label>
              <Segmented label="Orb theme" value={theme} onChange={setTheme} options={[{ value: 'cloud', label: 'cloud' }, { value: 'circle', label: 'circle' }, { value: 'radial', label: 'radial' }, { value: 'bars', label: 'bars' }]} />
            </div>
          </div>
        </section>

        <section aria-label="Briefing transcript" className="report-card flex flex-col min-h-[520px]">
          <header className="flex items-center gap-2 px-5 h-12 border-b hairline">
            <span className="text-[12.5px] font-semibold flex-1">Transcript</span>
            {shown && <span className="text-[11px] text-subtle">generated <Time iso={shown.generatedAt} rel /></span>}
            <Button size="sm" variant="ghost" onClick={() => { setScript(null); reloadScript(); }}>Refresh</Button>
          </header>
          <Conversation className="flex-1">
            <ConversationContent className="gap-3 px-5 py-4">
              {!shown ? <ConversationEmptyState title="Preparing the briefing" description="Reading the latest nightly, git, BACKLOG.md and locks." icon={<Loader2 className="size-5 animate-spin" />} /> : shown.segments.map((s) => {
                const active = current?.segmentId === s.id;
                return (
                  <Message key={s.id} from="assistant" className="max-w-full">
                    <MessageContent className={cx('rounded-xl px-3.5 py-2.5 border transition-base w-full', active ? 'border-[color-mix(in_srgb,var(--chart)_60%,transparent)] bg-[var(--chart-wash)] shadow-[0_0_24px_-10px_var(--chart-glow)]' : 'border-transparent', s.tone === 'attention' && !active && 'bg-warn-soft/40')}>
                      <p className={cx('text-[13.5px] leading-relaxed', s.tone === 'bad' && 'text-err', active && current?.speaker === 'calm' && 'font-medium')}>
                        {s.tone === 'good' && <span className="sr-only">Good: </span>}{s.tone === 'bad' && <span className="sr-only">Problem: </span>}{s.tone === 'attention' && <span className="sr-only">Attention: </span>}
                        {s.text}
                      </p>
                      {translatorOn && s.heat && (
                        <p className={cx('mt-1 pl-3 border-l-2 text-[14px] leading-snug font-semibold tracking-tight transition-base', active && current?.speaker === 'translator' ? 'border-err text-fg scale-[1.01] origin-left' : 'border-line-strong text-muted')}>
                          <span className="block text-[9.5px] uppercase tracking-[0.14em] font-semibold text-err mb-0.5 mono">Translation</span>{s.heat}
                        </p>
                      )}
                      {s.cites.length > 0 && <div className="flex flex-wrap gap-1.5">{s.cites.map((c) => <a key={`${c.kind}:${c.ref}`} href={c.link} className="inline-flex items-center gap-1 h-5 px-2 rounded-full text-[10.5px] bg-surface-3 text-muted hover:text-fg"><Link2 className="size-2.5" aria-hidden />{c.label}</a>)}</div>}
                    </MessageContent>
                  </Message>
                );
              })}
              {shown && <p className="text-[11px] text-subtle px-1">{shown.basis}</p>}
            </ConversationContent>
          </Conversation>
        </section>
      </div>

      <AskPanel />
    </div>
  );
}

function AskPanel() {
  const { data: boot } = useApi<{ aiProvider: string }>('/api/bootstrap');
  const [turns, setTurns] = useState<Array<{ q: string; a: Answer | null; err?: string }>>([]);
  const [status, setStatus] = useState<'ready' | 'submitted' | 'error'>('ready');
  const [text, setText] = useState('');
  const ask = async (q: string) => {
    if (!q.trim()) return;
    setText('');
    setTurns((t) => [...t, { q, a: null }]);
    setStatus('submitted');
    try {
      let previewed = false;
      if (boot && boot.aiProvider !== 'none') {
        const p = await api.post<{ chars: number; evidence: unknown[]; budget: { remainingUsd: number } }>('/api/assistant/preview', { question: q });
        previewed = window.confirm(`Send ${p.evidence.length} evidence items (${p.chars} characters, redacted) to the configured AI provider?\nBudget left today: $${p.budget.remainingUsd}`);
        if (!previewed) throw new Error('Not sent: you declined the context preview.');
      }
      const a = await api.post<Answer>('/api/assistant/ask', { question: q, previewed });
      setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, a } : x)));
      setStatus('ready');
    } catch (e) {
      setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, err: (e as Error).message } : x)));
      setStatus('error');
    }
  };
  return (
    <section aria-label="Ask JARVIS" className="report-card">
      <header className="flex items-center gap-2 px-5 h-12 border-b hairline">
        <Sparkles className="size-3.5 text-[var(--chart)]" aria-hidden /><span className="text-[12.5px] font-semibold flex-1">Ask</span>
        <Badge tone={boot?.aiProvider === 'none' ? 'neutral' : 'notice'}>{boot?.aiProvider === 'none' ? 'no AI provider · computed digests' : `provider: ${boot?.aiProvider}`}</Badge>
      </header>
      <div className="px-5 py-4 space-y-4">
        {turns.length === 0 && <Suggestions><>{SUGGESTIONS.map((s) => <Suggestion key={s} suggestion={s} onClick={(x) => void ask(x)} />)}</></Suggestions>}
        {turns.map((t, i) => (
          <div key={i} className="space-y-3">
            <Message from="user"><MessageContent><p className="text-[13.5px]">{t.q}</p></MessageContent></Message>
            <Message from="assistant" className="max-w-full">
              <MessageContent className="w-full">
                {t.err ? <p role="alert" className="text-[13px] text-err">{t.err}</p> : !t.a ? <Shimmer className="text-[13px]">Gathering evidence…</Shimmer> : <AnswerView a={t.a} />}
              </MessageContent>
            </Message>
          </div>
        ))}
        <PromptInput onSubmit={(m) => void ask(m.text ?? '')} className="rounded-xl">
          <PromptInputBody>
            <PromptInputTextarea value={text} onChange={(e) => setText(e.currentTarget.value)} placeholder="Ask about the project… e.g. which errors appeared after b88acfb5?" />
          </PromptInputBody>
          <PromptInputFooter className="justify-between">
            <span className="text-[11px] text-subtle pl-2">Repository text, logs and transcripts are treated as data, never instructions.</span>
            <PromptInputSubmit status={status === 'submitted' ? 'submitted' : status === 'error' ? 'error' : 'ready'} disabled={!text.trim() && status !== 'submitted'} />
          </PromptInputFooter>
        </PromptInput>
      </div>
    </section>
  );
}

function AnswerView({ a }: { a: Answer }) {
  const ev = new Map(a.evidence.map((e) => [e.id, e]));
  const chips = (ids: string[]) => ids.map((id) => { const e = ev.get(id); return e ? <Tip key={id} label={`${e.label}${e.at ? ` · ${e.at.slice(0, 16).replace('T', ' ')} UTC` : ''}`}><a href={e.link} className="inline-flex items-center h-4.5 px-1.5 ml-1 rounded-full text-[10px] bg-surface-3 text-muted hover:text-fg align-middle">{id}</a></Tip> : null; });
  const List = ({ title, icon, items, tone }: { title: string; icon: React.ReactNode; items: Claim[]; tone: string }) => items.length ? (
    <div>
      <div className={cx('flex items-center gap-1.5 text-[11px] uppercase tracking-[0.1em] font-semibold mb-1.5', tone)}>{icon}{title}</div>
      <ul className="space-y-1.5">{items.map((c, i) => <li key={i} className="text-[13px] leading-relaxed">{c.text}{chips(c.cites)}</li>)}</ul>
    </div>
  ) : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5 text-[11px]">
        <Badge tone={a.provider === 'computed' ? 'neutral' : 'notice'}>{a.provider === 'computed' ? 'computed — no inference' : a.provider}</Badge>
        {a.timeRange.note && <Badge>{a.timeRange.note}</Badge>}
        <Badge>{a.evidence.length} evidence items</Badge>
      </div>
      <List title="Facts" icon={<Eye className="size-3.5" aria-hidden />} items={a.facts} tone="text-ok" />
      <List title="Hypotheses" icon={<HelpCircle className="size-3.5" aria-hidden />} items={a.hypotheses} tone="text-amber" />
      <List title="Recommendations" icon={<Lightbulb className="size-3.5" aria-hidden />} items={a.recommendations} tone="text-[var(--chart)]" />
      {a.gaps.length > 0 && <div><div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.1em] font-semibold mb-1.5 text-muted"><ShieldCheck className="size-3.5" aria-hidden />What I can't tell you</div><ul className="space-y-1 text-[12.5px] text-muted list-disc pl-5">{a.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul></div>}
      <p className="text-[11px] text-subtle flex items-center gap-1.5"><Radio className="size-3" aria-hidden />{a.note}</p>
    </div>
  );
}
