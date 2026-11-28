import { existsSync, mkdirSync, readdirSync, statSync, rmSync, readFileSync, writeFileSync } from 'node:fs';

/** Scale 16-bit PCM samples in a WAV in place (with clipping). Only the 'data' chunk is touched. */
export function applyGain(file: string, gain: number): void {
  const b = readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return;
  let off = 12;
  let bits = 16;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') bits = b.readUInt16LE(off + 22);
    if (id === 'data') {
      if (bits !== 16) return;
      const end = Math.min(b.length, off + 8 + size);
      for (let i = off + 8; i + 1 < end; i += 2) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(b.readInt16LE(i) * gain))), i);
      writeFileSync(file, b);
      return;
    }
    off += 8 + size + (size % 2);
  }
}
import { join } from 'node:path';
import type { AppContext } from '../core/ctx.ts';
import type { GitSource } from '../sources/git.ts';
import type { LockSource } from '../sources/locks.ts';
import { run } from '../core/proc.ts';
import { sha256 } from '../core/hash.ts';
import { nowIso, pj } from '../db/db.ts';
import { decisions, latestNightly, nextSteps, resolveTz } from '../core/insights.ts';
import { log } from '../core/log.ts';

// The spoken morning briefing. Every statement is computed from indexed evidence and carries citations;
// nothing is inferred or invented.
// It is delivered ONLY by a translator persona (the DIRECTOR's call, 2026-09-14). Each segment is a rant that opens on
// the fact, lights the fuse, then goes off; three intensity levels render with rising pace, roughness and loudness.
//   luther - in the spirit of Luther, the Anger Translator (Key & Peele)
//   hype   - a stage hype man calling the stats like it is a show
// Original lines (not quotes), clean language, no cloned or imitated voices, no accent or dialect caricature,
// same facts only. The calm sentence stays in the transcript with its citations.
// Speech is rendered locally (Piper neural voices, or Windows speech with SSML): offline, free.

export type Style = 'jarvis' | 'translator';
export type Persona = 'luther' | 'hype';
export type Heat = 0 | 1 | 2;
export interface Phrase { t: string; lvl: Heat }
export interface Cite { kind: string; ref: string; label: string; link: string }
export interface Segment { id: string; kind: string; text: string; heat: string | null; rant: Phrase[]; cites: Cite[]; tone: 'neutral' | 'good' | 'bad' | 'attention' }
export interface BriefingScript { generatedAt: string; nightly: string | null; persona: Persona; segments: Segment[]; basis: string }
export interface Utterance { segmentId: string; speaker: 'calm' | 'translator'; text: string; lvl: Heat }

const spokenStamp = (stamp: string) => stamp.replace(/_(\d\d)(\d\d)$/, ' at $1:$2');
const ACRONYMS = new Set(['DIRECTOR', 'BACKLOG', 'MCP', 'UI', 'OK', 'RED', 'GREEN', 'PROJECT', 'UE']);
const NUM_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const say = (n: number) => (n >= 0 && n <= 20 ? NUM_WORDS[n] : String(n));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const Say = (n: number) => cap(say(n));
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
/** A rant: [text, level] pairs. Level 0 carries the fact, 1 lights the fuse, 2 goes off. */
const rant = (...p: Array<[string, Heat]>): Phrase[] => p.map(([t, lvl]) => ({ t, lvl }));

/** Text for the speech engine: no markdown, no paths, no hashes read aloud character by character. */
export function speakable(t: string): string {
  return t.replace(/`/g, '').replace(/\*\*?/g, '').replace(/[A-Za-z]:\\[^\s,;)]+/g, 'a file').replace(/\b[0-9a-f]{8,40}\b/g, 'a commit')
    .replace(/uu\/s/g, 'units per second').replace(/→/g, 'to').replace(/\s+/g, ' ').trim();
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** SSML (Windows voices). The translator's pitch, pace and volume climb with the rant level; ALL-CAPS words get strong emphasis. */
export function toSsml(text: string, speaker: 'calm' | 'translator', rate: number, lvl: Heat = 0): string {
  const base = 1 + rate * 0.08;
  const body = xml(speakable(text)).replace(/\b([A-Z][A-Z'’]{1,})\b/g, (w) => (ACRONYMS.has(w) ? w : `<emphasis level="strong">${w.toLowerCase()}</emphasis>`));
  const hot = [{ r: 1.06, p: '+4%', v: 'loud' }, { r: 1.2, p: '+14%', v: 'x-loud' }, { r: 1.34, p: '+26%', v: 'x-loud' }][lvl];
  const prosody = speaker === 'translator'
    ? `<prosody rate="${(base * hot.r).toFixed(2)}" pitch="${hot.p}" volume="${hot.v}">${body}</prosody>`
    : `<prosody rate="${base.toFixed(2)}">${body}</prosody>`;
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US">${prosody}</speak>`;
}

/** Piper delivery per rant level: shorter length_scale = faster, higher noise = rougher, gain = louder (clipped). */
const PIPER_HEAT: Record<Heat, { length: number; noise: number; noiseW: number; gain: number }> = {
  0: { length: 0.96, noise: 0.72, noiseW: 0.9, gain: 1.15 },
  1: { length: 0.84, noise: 0.86, noiseW: 1.05, gain: 1.5 },
  2: { length: 0.72, noise: 0.98, noiseW: 1.2, gain: 1.9 },
};

export class Briefing {
  private ctx: AppContext;
  private git: GitSource;
  private locks: LockSource;
  private dir: string;
  private voiceCache: { at: number; voices: string[]; engine: string } | null = null;
  constructor(ctx: AppContext, git: GitSource, locks: LockSource) {
    this.ctx = ctx; this.git = git; this.locks = locks;
    this.dir = join(ctx.dataDir, 'briefings');
    mkdirSync(this.dir, { recursive: true });
  }

  script(persona: Persona = 'luther'): BriefingScript {
    const db = this.ctx.db;
    const segs: Segment[] = [];
    const hype = persona === 'hype';
    /** the same facts, two deliveries: pick the persona's rant */
    const by = (luther: Phrase[], hypeMan: Phrase[]) => (hype ? hypeMan : luther);
    const add = (kind: string, text: string, r: Phrase[], cites: Cite[] = [], tone: Segment['tone'] = 'neutral') =>
      segs.push({ id: sha256(kind + text).slice(0, 12), kind, text, heat: r.map((p) => p.t).join(' '), rant: r, cites, tone });
    const tz = resolveTz(this.ctx.config.timezone);
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
    const n = latestNightly(db);
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const basis = `Computed from RESULTS.md, git, BACKLOG.md, .otto_locks and the artifact index. Not AI-written. The ${hype ? 'hype man' : 'Anger Translator'} only re-says the same facts.`;
    if (!n) {
      add('empty', `${greeting}. I have no nightly verification on record yet, so there is nothing to report.`,
        by(rant(['No nightly on record.', 0], ['None. Zero. Nothing.', 1], ['I cannot yell about a build that never even RAN!', 2]),
          rant(['No nightly on record.', 0], ['Nothing?!', 1], ['I cannot hype a build that never even RAN!', 2])));
      return { generatedAt: nowIso(), nightly: null, persona, segments: segs, basis: 'No nightly RESULTS.md indexed.' };
    }
    const nCite: Cite = { kind: 'nightly', ref: n.id, label: `RESULTS.md ${n.stamp}`, link: `#/verification?nightly=${encodeURIComponent(n.id)}` };
    const hoursAgo = Math.round((Date.now() - Date.parse(n.occurred_at)) / 3600_000);
    const finished = hoursAgo <= 1 ? 'Finished within the hour.' : `Finished ${say(hoursAgo)} hours ago.`;
    add('greeting', `${greeting}. Here is the report from the last nightly verification, which finished ${hoursAgo <= 1 ? 'within the hour' : `about ${hoursAgo} hours ago`}, on ${spokenStamp(n.stamp)}.`,
      by(rant([`${greeting}. This is the nightly report, from ${spokenStamp(n.stamp)}.`, 0], [finished, 1], ['And you are gonna SIT there, and you are gonna HEAR it!', 2]),
        rant([`${greeting}! Nightly report, from ${spokenStamp(n.stamp)}.`, 0], [finished, 1], ['Everybody make some NOISE for the nightly!', 2])), [nCite]);
    const total = (n.passed ?? 0) + (n.failed ?? 0);
    const checks = pj<{ checks?: Array<{ ok: boolean; text: string }>; suites?: { passed: number; total: number } | null }>(n.checks_json, {});
    if (n.verdict === 'GREEN') {
      add('verdict', `It came back green. All ${n.passed} checks passed, none failed.`,
        by(rant(['It came back green.', 0], [`${Say(n.passed ?? 0)} checks. ${Say(n.passed ?? 0)} for ${say(n.passed ?? 0)}.`, 1], ['Not ONE failure! Somebody frame it! Put it on the FRIDGE!', 2]),
          rant(['It came back green.', 0], [`${Say(n.passed ?? 0)} checks! ${Say(n.passed ?? 0)} for ${say(n.passed ?? 0)}!`, 1], ['ZERO failures! Put your hands UP!', 2])), [nCite], 'good');
    } else if (n.verdict === 'RED') {
      add('verdict', `It came back red. ${n.failed} of ${total} checks failed.`,
        by(rant(['It came back red.', 0], [`${Say(n.failed ?? 0)} out of ${say(total)} checks failed.`, 1], ['In a NIGHTLY! It has ONE job! ONE JOB!', 2]),
          rant(['It came back red.', 0], [`${Say(n.failed ?? 0)} out of ${say(total)} checks failed!`, 1], ['Nah, nah, NAH! We run it BACK!', 2])), [nCite], 'bad');
      for (const c of (checks.checks ?? []).filter((x) => !x.ok).slice(0, 4)) {
        const what = `This one failed: ${speakable(c.text.split('|')[0])}.`;
        add('failure', `Failed: ${speakable(c.text)}.`,
          by(rant([what, 0], ['FAILED!', 1], ['Somebody explain that to me! With a LOG LINE!', 2]),
            rant([what, 0], ['Hold up. HOLD UP!', 1], ['Bring me the LOG LINE! Let us GO!', 2])), [nCite], 'bad');
      }
    } else {
      add('verdict', 'That run did not record a verdict, so I cannot tell you whether it was green.',
        by(rant(['That run did not record a verdict.', 0], ['No verdict? NO VERDICT?', 1], ['What am I supposed to DO with that?!', 2]),
          rant(['That run did not record a verdict.', 0], ['No verdict?!', 1], ['Cut the MUSIC! We need a verdict!', 2])), [nCite], 'attention');
    }

    const tests = db.all<{ test: string; checks: number | null }>('SELECT test, checks FROM selftest_counts WHERE run_id = ?', n.id);
    const expected: Record<string, number> = { economy: 52, challenges: 21 };
    const relevant = tests.filter((t) => t.test in expected);
    if (relevant.length) {
      const allMatch = relevant.every((t) => t.checks === expected[t.test]);
      const name = (t: string) => (t === 'challenges' ? 'challenge' : t);
      const parts = relevant.map((t) => t.checks === expected[t.test]
        ? `the ${name(t.test)} self-test reported ${t.checks} checks, exactly the asserted ${expected[t.test]}`
        : `the ${name(t.test)} self-test reported ${t.checks ?? 'no'} checks, which does not match the asserted ${expected[t.test]}`);
      const matchFact = `Self-tests: ${relevant.map((t) => `${name(t.test)}, ${say(t.checks!)} out of ${say(expected[t.test])}`).join('. ')}.`;
      const missFact = `The ${relevant.filter((t) => t.checks !== expected[t.test]).map((t) => name(t.test)).join(' and ')} self-test counts do not match what we asserted.`;
      add('selftests', cap(`${parts.join(', and ')}.`),
        allMatch
          ? by(rant([matchFact, 0], ['EXACT numbers!', 1], ['THAT is how you write a test!', 2]), rant([matchFact, 0], ['EXACT numbers!', 1], ['That is how you DO it! Let us GO!', 2]))
          : by(rant([missFact, 0], ['They do NOT match!', 1], ['A test that cannot fail is NOT a TEST! It is in the RULES!', 2]), rant([missFact, 0], ['Wait, wait, WAIT!', 1], ['A test has got to be able to FAIL! That is the RULE!', 2])),
        [nCite], allMatch ? 'good' : 'bad');
    }
    if (checks.suites) {
      const g = checks.suites;
      const fact = `Suites: ${say(g.passed)} of ${say(g.total)} passed.`;
      const missed = g.total - g.passed;
      add('suites', `The suites cleared ${g.passed} of ${g.total}.`,
        g.passed === g.total
          ? by(rant([fact, 0], ['Every. Single. Suite.', 1], ['Clean SWEEP!', 2]), rant([fact, 0], ['Every! Single! Suite!', 1], ['CLEAN SWEEP! Somebody hit the AIR HORN!', 2]))
          : by(rant([fact, 0], [`${Say(missed)} ${plural(missed, 'suite', 'suites')} did NOT make it through!`, 2]), rant([fact, 0], [`${Say(missed)} ${plural(missed, 'suite', 'suites')} down! We are going BACK in!`, 2])),
        [nCite], g.passed === g.total ? 'good' : 'bad');
    }

    const since = n.occurred_at;
    const commits = db.all<{ hash: string; subject: string }>('SELECT hash, subject FROM commits WHERE committed_at > ? ORDER BY committed_at DESC', since);
    const commitCites = commits.slice(0, 3).map((c) => ({ kind: 'commit', ref: c.hash, label: `commit ${c.hash.slice(0, 8)}`, link: `#/git?commit=${c.hash}` }));
    if (commits.length) {
      const fact = `${Say(commits.length)} ${plural(commits.length, 'commit', 'commits')} since the nightly. The latest: ${speakable(commits[0].subject)}.`;
      add('commits', `Since that run, ${commits.length} ${plural(commits.length, 'commit has', 'commits have')} landed. The latest: ${speakable(commits[0].subject)}.`,
        by(rant([fact, 0], [`And not ONE of ${plural(commits.length, 'it', 'them')} has been through a nightly yet!`, 1], ['Proof, or it did NOT HAPPEN!', 2]),
          rant([fact, 0], [`None of ${plural(commits.length, 'it', 'them')} has seen a nightly yet!`, 1], ['Proof or it DID NOT HAPPEN! Say it with me!', 2])), commitCites);
    } else {
      add('commits', 'No commits have landed since that run.',
        by(rant(['No commits since the nightly.', 0], ['Zero! The repo is taking a NAP!', 2]), rant(['No commits since the nightly.', 0], ['It is QUIET in here! Somebody wake the REPO up!', 2])), [nCite]);
    }

    const ticks = db.all<{ id: string; title: string; proof: string | null }>("SELECT id, title, json_extract(payload_json, '$.proof') AS proof FROM events WHERE type = 'backlog.ticked' AND occurred_at > ? ORDER BY occurred_at DESC", since);
    if (ticks.length) {
      const first = speakable(ticks[0].title.replace(/^Ticked: /, ''));
      const fact = `${Say(ticks.length)} backlog ${plural(ticks.length, 'item', 'items')} ticked off, including ${first}.`;
      const proofed = ticks.every((t) => t.proof);
      add('ticks', `${ticks.length} backlog ${plural(ticks.length, 'item was', 'items were')} ticked off, including ${first}.`,
        by(rant([fact, 0], [proofed ? 'With a PROOF line!' : 'Ticked OFF!', 1], ['THAT is what I like to HEAR!', 2]),
          rant([fact, 0], [proofed ? 'With a PROOF line!' : 'Ticked!', 1], ['That is what I am TALKING about!', 2])),
        ticks.slice(0, 3).map((t) => ({ kind: 'event', ref: t.id, label: t.title.slice(0, 60), link: `#/activity?event=${t.id}` })), 'good');
    }

    const suspect = db.all<{ folder: string; n: number; w: number }>('SELECT folder, COUNT(*) AS n, MIN(width) AS w FROM artifacts WHERE suspect = 1 AND present = 1 AND mtime_ms > ? GROUP BY folder', Date.parse(since) - 24 * 3600_000);
    for (const s of suspect) {
      const where = s.folder.split('/')[0].replace(/_/g, ' ');
      const fact = `${Say(s.n)} still ${plural(s.n, 'image', 'images')} in ${where} look wrong.`;
      add('suspect', `A word of caution: ${s.n} still ${plural(s.n, 'image', 'images')} in ${where} ${plural(s.n, 'has', 'have')} implausible dimensions, most likely captured from a squeezed editor viewport. I would not trust ${plural(s.n, 'it', 'them')} as evidence.`,
        by(rant([fact, 0], [`${s.w} pixels WIDE.`, 1], ['That is not a screenshot! That is a BARCODE!', 2]),
          rant([fact, 0], [`${s.w} pixels wide!`, 1], ['That is not a screenshot, that is a BARCODE! Get it OUT of here!', 2])),
        [{ kind: 'artifact', ref: s.folder, label: `${s.n} suspect stills`, link: `#/artifacts?suspect=1&folder=${encodeURIComponent(s.folder)}` }], 'attention');
    }

    const tree = this.git.tree;
    if (tree && tree.entries.length) {
      const k = tree.entries.length;
      const fact = `${Say(k)} uncommitted ${plural(k, 'change', 'changes')} in the working tree.`;
      add('tree', `The working tree currently has ${k} uncommitted ${plural(k, 'change', 'changes')}. The rules say never to sleep on a dirty tree.`,
        by(rant([fact, 0], ['Just SITTING there!', 1], ['Never sleep on a dirty tree! That is rule FIVE!', 2]),
          rant([fact, 0], ['Just SITTING there!', 1], ['Rule FIVE! Commit it! Let us GO!', 2])),
        [{ kind: 'git', ref: 'tree', label: 'git status', link: '#/git?tab=tree' }], 'attention');
    }
    const stale = this.locks.snapshot().items.filter((l) => l.stale);
    if (stale.length) {
      const holders = [...new Set(stale.map((s) => s.holder))].join(' and ');
      const fact = `${Say(stale.length)} ${plural(stale.length, 'checkout', 'checkouts')} older than ninety minutes, held by ${holders}.`;
      add('locks', `${stale.length} ${plural(stale.length, 'checkout is', 'checkouts are')} older than ninety minutes, held by ${holders}.`,
        by(rant([fact, 0], ['NINETY minutes!', 1], [`Somebody go check on ${holders}! Blink twice if you are OKAY!`, 2]),
          rant([fact, 0], ['NINETY minutes!', 1], [`${cap(holders)}, where are you AT? Give me a SIGN!`, 2])),
        [{ kind: 'locks', ref: 'locks', label: '.otto_locks', link: '#/agents' }], 'attention');
    }

    const open = decisions(db, 'open');
    if (open.length) {
      const d = open[0];
      const fact: [string, Heat] = [`${Say(open.length)} ${plural(open.length, 'decision', 'decisions')} waiting on you. First up: ${speakable(d.question)}`, 0];
      const rec: Array<[string, Heat]> = d.recommendation ? [[`OTTO recommends: ${speakable(d.recommendation)}.`, 0]] : [];
      add('decisions', `${open.length} ${plural(open.length, 'decision is', 'decisions are')} waiting on you. The first: ${speakable(d.question)}${d.recommendation ? ` OTTO recommends: ${speakable(d.recommendation)}.` : ''}`,
        by(rant(fact, ...rec, [`${plural(open.length, 'It is', 'They are')} not gonna decide ${plural(open.length, 'ITSELF', 'THEMSELVES')}!`, 1], ['OTTO is good! But she is NOT a MIND READER!', 2]),
          rant(fact, ...rec, ['The clock is TICKING!', 1], ['Make the CALL! The crowd is WAITING!', 2])),
        [{ kind: 'decision', ref: d.id, label: 'Decisions inbox', link: `#/decisions?id=${encodeURIComponent(d.id)}` }], 'attention');
    }
    const ns = nextSteps(db, this.locks.snapshot().items);
    if (ns.steps[0]) {
      const fact = `Next up, by backlog order: ${speakable(ns.steps[0].title)}.`;
      add('next', `By backlog order, the next item is: ${speakable(ns.steps[0].title)}.`,
        by(rant([fact, 0], ['And I want PROOF.', 1], ["Not 'should work'. PROOF!", 2]), rant([fact, 0], ['And we want PROOF!', 1], ["Not 'should work'! PROOF! Let us GO!", 2])),
        [{ kind: 'backlog', ref: ns.steps[0].key, label: `BACKLOG.md line ${ns.steps[0].line}`, link: `#/board?item=${encodeURIComponent(ns.steps[0].key)}` }]);
    }
    const green = n.verdict === 'GREEN';
    add('closing', green ? 'That concludes the briefing. The proof, as always, is one click away.' : 'That concludes the briefing. I suggest starting with the failures; the evidence is linked.',
      green
        ? by(rant(['That is the briefing.', 0], ['Now go make something ELSE green!', 2]), rant(['That is the briefing!', 0], ['Now go get me ANOTHER green! Let us GO!', 2]))
        : by(rant(['That is the briefing. Start with the failures.', 0], ['Fix it! THEN we will talk!', 2]), rant(['That is the briefing. Start with the failures.', 0], ['Fix it, run it back, and bring the NOISE!', 2])));
    return { generatedAt: nowIso(), nightly: n.id, persona, segments: segs, basis };
  }

  private warming = false;
  /** Pre-render the current briefing (both personas) with the default translator voice so "Brief me" starts instantly. */
  async warm(): Promise<void> {
    if (this.warming) return;
    const v = this.piperVoices();
    const hot = v.find((x) => /joe/.test(x)) ?? v[0];
    if (!hot) return;
    this.warming = true;
    const t0 = Date.now();
    try {
      for (const p of ['luther', 'hype'] as const) await this.render(this.utterances(this.script(p)), { calm: hot, translator: hot }, 0);
      log.info(`briefing pre-rendered in ${Date.now() - t0} ms`);
    } catch (e) { log.warn(`briefing pre-render failed: ${(e as Error).message}`); }
    finally { this.warming = false; }
  }

  /** Only the translator persona speaks: every phrase of every rant, in order. `_style` is accepted for API compatibility. */
  utterances(script: BriefingScript, _style?: Style): Utterance[] {
    const out: Utterance[] = [];
    for (const s of script.segments) {
      const phrases = s.rant.length ? s.rant : [{ t: s.text, lvl: 0 as Heat }];
      for (const p of phrases) out.push({ segmentId: s.id, speaker: 'translator', text: p.t, lvl: p.lvl });
    }
    return out;
  }

  private get voiceDir() { return join(this.ctx.dataDir, 'voices'); }
  private get piperExe() { return join(this.voiceDir, 'piper', 'piper.exe'); }

  /** Piper neural voices (offline): any <name>.onnx + .onnx.json in the app's voices folder, listed as "piper:<name>". */
  piperVoices(): string[] {
    if (!existsSync(this.piperExe)) return [];
    return readdirSync(this.voiceDir).filter((f) => f.endsWith('.onnx') && existsSync(join(this.voiceDir, `${f}.json`))).map((f) => `piper:${f.replace(/\.onnx$/, '')}`);
  }

  /** Voices: Piper first (neural), then Windows WinRT voices (includes OneCore voices such as Mark), System.Speech as fallback. */
  async voices(): Promise<{ voices: string[]; engine: string }> {
    const winrtVoices = await this.windowsVoices();
    const piper = this.piperVoices();
    return { voices: [...piper, ...winrtVoices.voices], engine: piper.length ? `Piper neural + ${winrtVoices.engine}` : winrtVoices.engine };
  }

  private async windowsVoices(): Promise<{ voices: string[]; engine: string }> {
    if (this.voiceCache && Date.now() - this.voiceCache.at < 10 * 60_000) return this.voiceCache;
    const winrt = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', '$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]; [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | ForEach-Object { $_.DisplayName }'], { timeoutMs: 20_000 });
    let voices = winrt.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    let engine = 'Windows speech (WinRT, offline)';
    if (!voices.length) {
      const sapi = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | Where-Object Enabled | ForEach-Object { $_.VoiceInfo.Name }'], { timeoutMs: 20_000 });
      voices = sapi.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      engine = 'Windows System.Speech (offline)';
    }
    this.voiceCache = { at: Date.now(), voices, engine };
    return this.voiceCache;
  }

  /** Render each utterance to its own WAV (Piper or Windows speech, per speaker), preserving order. */
  async render(utts: Utterance[], voices: { calm: string; translator: string }, rate: number): Promise<Array<Utterance & { audio: string; bytes: number }>> {
    const { voices: installed } = await this.voices();
    for (const v of [voices.calm, voices.translator]) if (!installed.includes(v)) throw new Error(`voice not installed: ${v}`);
    const voiceOf = (u: Utterance) => (u.speaker === 'translator' ? voices.translator : voices.calm);
    const piperIdx: number[] = [];
    const winIdx: number[] = [];
    utts.forEach((u, i) => (voiceOf(u).startsWith('piper:') ? piperIdx : winIdx).push(i));
    const out: Array<Utterance & { audio: string; bytes: number }> = new Array(utts.length);
    if (piperIdx.length) (await this.renderPiper(piperIdx.map((i) => utts[i]), voices, rate)).forEach((r, k) => { out[piperIdx[k]] = r; });
    if (winIdx.length) (await this.renderWindows(winIdx.map((i) => utts[i]), voices, rate)).forEach((r, k) => { out[winIdx[k]] = r; });
    this.prune();
    return out;
  }

  /**
   * Piper: one process per (model, delivery) group reading JSON lines on stdin, so a model loads once per group.
   * Translator phrases escalate by level (PIPER_HEAT): faster, rougher, louder. Piper has no pitch control.
   */
  private async renderPiper(utts: Utterance[], voices: { calm: string; translator: string }, rate: number): Promise<Array<Utterance & { audio: string; bytes: number }>> {
    const r = Math.max(-5, Math.min(5, Math.round(rate)));
    const jobs = utts.map((u) => {
      const voice = (u.speaker === 'translator' ? voices.translator : voices.calm).slice('piper:'.length);
      if (!/^[\w.-]+$/.test(voice)) throw new Error('invalid piper voice name');
      const h = u.speaker === 'translator' ? PIPER_HEAT[u.lvl] : { length: 1, noise: 0.667, noiseW: 0.8, gain: 1 };
      const args = { length_scale: +(h.length * (1 - r * 0.07)).toFixed(3), noise_scale: h.noise, noise_w: h.noiseW, gain: h.gain };
      // shouted words stay loud through level and punctuation, not through capitals (Piper would spell them out)
      const text = speakable(u.text).replace(/\b([A-Z][A-Z'’]{1,})\b/g, (w) => (ACRONYMS.has(w) ? w : w.toLowerCase()));
      return { u, voice, args, text, key: sha256(`piper|${voice}|${JSON.stringify(args)}|${text}`).slice(0, 24) };
    });
    const groups = new Map<string, typeof jobs>();
    for (const j of jobs) {
      if (existsSync(join(this.dir, `${j.key}.wav`))) continue;
      const g = `${j.voice}|${j.args.length_scale}|${j.args.noise_scale}|${j.args.noise_w}`;
      groups.set(g, [...(groups.get(g) ?? []), j]);
    }
    // deliveries render in parallel: one Piper process per group, the model loads once per process
    await Promise.all([...groups.values()].map(async (list) => {
      const { voice, args } = list[0];
      const input = list.map((j) => JSON.stringify({ text: j.text, output_file: join(this.dir, `${j.key}.wav`) })).join('\n') + '\n';
      const res = await run(this.piperExe, ['--model', join(this.voiceDir, `${voice}.onnx`), '--json-input', '--length_scale', String(args.length_scale), '--noise_scale', String(args.noise_scale), '--noise_w', String(args.noise_w), '--sentence_silence', '0.08'],
        { input, timeoutMs: 180_000, cwd: join(this.voiceDir, 'piper') });
      if (res.code !== 0) throw new Error(`piper failed: ${(res.stderr || res.stdout).slice(-400)}`);
      for (const j of list) if (j.args.gain !== 1) applyGain(join(this.dir, `${j.key}.wav`), j.args.gain);
    }));
    return jobs.map((j) => ({ ...j.u, audio: j.key, bytes: existsSync(join(this.dir, `${j.key}.wav`)) ? statSync(join(this.dir, `${j.key}.wav`)).size : 0 }));
  }

  /** Windows speech (WinRT + SSML), cached by SSML + voice. Text reaches PowerShell only through an env var. */
  private async renderWindows(utts: Utterance[], voices: { calm: string; translator: string }, rate: number): Promise<Array<Utterance & { audio: string; bytes: number }>> {
    const r = Math.max(-5, Math.min(5, Math.round(rate)));
    const jobs = utts.map((u) => {
      const voice = u.speaker === 'translator' ? voices.translator : voices.calm;
      const ssml = toSsml(u.text, u.speaker, r, u.lvl);
      return { u, voice, ssml, key: sha256(`${ssml}|${voice}`).slice(0, 24) };
    });
    const todo = jobs.filter((j) => !existsSync(join(this.dir, `${j.key}.wav`)));
    if (todo.length) {
      const payload = Buffer.from(JSON.stringify(todo.map((j) => ({ file: join(this.dir, `${j.key}.wav`), ssml: j.ssml, voice: j.voice })))).toString('base64');
      const ps = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $null = $task.Wait(-1); $task.Result }
$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$all = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices
$jobs = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:OTTO_JOBS)) | ConvertFrom-Json
foreach ($j in $jobs) {
  $synth.Voice = $all | Where-Object { $_.DisplayName -eq $j.voice } | Select-Object -First 1
  $stream = Await ($synth.SynthesizeSsmlToStreamAsync($j.ssml)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
  $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
  $null = Await ($reader.LoadAsync([uint32]$stream.Size)) ([uint32])
  $bytes = New-Object byte[] ([int]$stream.Size)
  $reader.ReadBytes($bytes)
  [IO.File]::WriteAllBytes($j.file, $bytes)
}`;
      const res = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 180_000, env: { ...process.env, OTTO_JOBS: payload } });
      if (res.code !== 0) throw new Error(`speech engine failed: ${(res.stderr || res.stdout).slice(0, 400)}`);
    }
    this.prune();
    return jobs.map((j) => ({ ...j.u, audio: j.key, bytes: existsSync(join(this.dir, `${j.key}.wav`)) ? statSync(join(this.dir, `${j.key}.wav`)).size : 0 }));
  }

  audioPath(key: string): string | null {
    if (!/^[0-9a-f]{24}$/.test(key)) return null;
    const p = join(this.dir, `${key}.wav`);
    return existsSync(p) ? p : null;
  }

  private prune(): void {
    const files = readdirSync(this.dir).map((f) => ({ p: join(this.dir, f), t: statSync(join(this.dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const f of files.slice(400)) rmSync(f.p, { force: true });
  }
}
