import type { Db } from '../db/db.ts';
import { nowIso, j, pj } from '../db/db.ts';
import { stableId } from './hash.ts';
import { redact, redactDeep } from './redact.ts';
import { bus } from './bus.ts';

export type Severity = 'debug' | 'info' | 'notice' | 'warning' | 'error' | 'critical';
export type Provenance = 'OBSERVED' | 'INFERRED' | 'MANUAL';
export type EvStatus = 'active' | 'completed' | 'failed' | 'stale' | 'unknown';

export interface SourceRef { file?: string; line?: number; commit?: string; url?: string; folder?: string; note?: string }

export interface NewEvent {
  source: string;
  sourceEventId: string;
  type: string;
  schemaVersion?: number;
  occurredAt: string; // ISO UTC
  actor?: string | null;
  title: string;
  summary?: string | null;
  severity?: Severity;
  status?: EvStatus | null;
  provenance?: Provenance;
  confidence?: number;
  sensitivity?: 'normal' | 'sensitive';
  workstream?: string | null;
  payload?: unknown;
  ref?: SourceRef | null;
  contentHash?: string | null;
  /** Extra text to put in the search index (not stored as a column). */
  searchText?: string;
  /** Do not broadcast live (used by backfills to avoid flooding the UI). */
  quiet?: boolean;
}

export interface EventRow {
  id: string; source_id: string; source_event_id: string; type: string; schema_version: number; occurred_at: string;
  ingested_at: string; actor: string | null; title: string; summary: string | null; severity: Severity; status: string | null;
  provenance: Provenance; confidence: number; sensitivity: string; redactions: number; workstream: string | null;
  payload_json: string | null; source_ref_json: string | null; content_hash: string | null; project_id: string;
}

type Listener = (ev: EventRow) => void;

export class EventStore {
  private listeners: Listener[] = [];
  private db: Db;
  constructor(db: Db) { this.db = db; }

  onInsert(fn: Listener): void { this.listeners.push(fn); }

  /** Idempotent: the id is derived from (source, sourceEventId), so re-ingesting never duplicates. */
  emit(e: NewEvent): { id: string; inserted: boolean } {
    const id = stableId(e.source, e.sourceEventId);
    const t = redact(e.title);
    const s = redact(e.summary ?? null);
    const p = redactDeep(e.payload ?? null);
    const redactions = t.count + s.count + p.count;
    const ingestedAt = nowIso();
    const res = this.db.run(
      `INSERT OR IGNORE INTO events (id, source_id, source_event_id, type, schema_version, occurred_at, ingested_at, actor, title, summary,
        severity, status, provenance, confidence, sensitivity, redactions, workstream, payload_json, source_ref_json, content_hash)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, e.source, e.sourceEventId, e.type, e.schemaVersion ?? 1, e.occurredAt, ingestedAt, e.actor ?? null, t.text.slice(0, 500),
      s.text ? s.text.slice(0, 4000) : null, e.severity ?? 'info', e.status ?? null, e.provenance ?? 'OBSERVED', e.confidence ?? 1,
      e.sensitivity ?? 'normal', redactions, e.workstream ?? null, j(p.value), j(e.ref ?? null), e.contentHash ?? null,
    );
    const inserted = Number(res.changes) > 0;
    if (inserted) {
      indexSearch(this.db, 'event', id, t.text, [s.text, e.searchText ? redact(e.searchText).text : ''].filter(Boolean).join('\n'), e.occurredAt);
      const row = this.db.get<EventRow>('SELECT * FROM events WHERE id = ?', id)!;
      if (!e.quiet) {
        bus.publish('event', toApiEvent(row));
        // backfilled history never triggers notifications
        for (const l of this.listeners) { try { l(row); } catch { /* listener errors never break ingestion */ } }
      }
    }
    return { id, inserted };
  }

  /** Update mutable fields of an existing event (status/summary/payload) - e.g. a lock becoming stale. */
  update(id: string, patch: { status?: EvStatus; summary?: string; payload?: unknown; severity?: Severity }): void {
    const cur = this.db.get<EventRow>('SELECT * FROM events WHERE id = ?', id);
    if (!cur) return;
    this.db.run('UPDATE events SET status = ?, summary = ?, payload_json = ?, severity = ? WHERE id = ?',
      patch.status ?? cur.status, patch.summary !== undefined ? redact(patch.summary).text : cur.summary,
      patch.payload !== undefined ? j(redactDeep(patch.payload).value) : cur.payload_json, patch.severity ?? cur.severity, id);
    const row = this.db.get<EventRow>('SELECT * FROM events WHERE id = ?', id)!;
    bus.publish('event', { ...toApiEvent(row), updated: true });
  }
}

export function toApiEvent(r: EventRow) {
  return {
    id: r.id, source: r.source_id, sourceEventId: r.source_event_id, type: r.type, schemaVersion: r.schema_version,
    occurredAt: r.occurred_at, ingestedAt: r.ingested_at, actor: r.actor, title: r.title, summary: r.summary,
    severity: r.severity, status: r.status, provenance: r.provenance, confidence: r.confidence, sensitivity: r.sensitivity,
    redactions: r.redactions, workstream: r.workstream, payload: pj(r.payload_json, null), ref: pj(r.source_ref_json, null),
    contentHash: r.content_hash,
  };
}
export type ApiEvent = ReturnType<typeof toApiEvent>;

/** Upsert a document into the FTS index. `kind`+`ref` identify it; re-indexing replaces the old row. */
export function indexSearch(db: Db, kind: string, ref: string, title: string, body: string, at: string | null): void {
  const existing = db.get<{ rowid_fts: number }>('SELECT rowid_fts FROM search_refs WHERE kind = ? AND ref = ?', kind, ref);
  if (existing) db.run('DELETE FROM search_fts WHERE rowid = ?', existing.rowid_fts);
  const r = db.run('INSERT INTO search_fts (kind, ref, title, body, at) VALUES (?,?,?,?,?)', kind, ref, title ?? '', (body ?? '').slice(0, 200_000), at);
  db.run('INSERT OR REPLACE INTO search_refs (kind, ref, rowid_fts) VALUES (?,?,?)', kind, ref, Number(r.lastInsertRowid));
}

export function unindexSearch(db: Db, kind: string, ref: string): void {
  const existing = db.get<{ rowid_fts: number }>('SELECT rowid_fts FROM search_refs WHERE kind = ? AND ref = ?', kind, ref);
  if (!existing) return;
  db.run('DELETE FROM search_fts WHERE rowid = ?', existing.rowid_fts);
  db.run('DELETE FROM search_refs WHERE kind = ? AND ref = ?', kind, ref);
}

export function addLink(db: Db, from: { kind: string; id: string }, to: { kind: string; id: string }, method: string, detail?: string, confidence = 1): void {
  const id = stableId('link', from.kind, from.id, to.kind, to.id, method);
  db.run('INSERT OR IGNORE INTO links (id, from_kind, from_id, to_kind, to_id, method, detail, confidence, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, from.kind, from.id, to.kind, to.id, method, detail ?? null, confidence, nowIso());
}

export function linksFor(db: Db, kind: string, id: string) {
  return db.all<{ from_kind: string; from_id: string; to_kind: string; to_id: string; method: string; detail: string | null; confidence: number }>(
    `SELECT from_kind, from_id, to_kind, to_id, method, detail, confidence FROM links
     WHERE (from_kind = ? AND from_id = ?) OR (to_kind = ? AND to_id = ?)`, kind, id, kind, id);
}
