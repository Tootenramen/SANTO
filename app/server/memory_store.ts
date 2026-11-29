// APP-11, core's part of ANA memory: where confirmed facts are kept. server/ai/memory.ts owns what a fact may be and what
// it may do; this file only stores one, lists them and removes one, each change in the audit chain. Nothing in the engine,
// the agents, the packs or the model code imports this file (memory_store.test.ts holds that).
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { newFact } from "./ai/memory.ts";
import type { Confirmer, Fact } from "./ai/memory.ts";

export type StoredFact = Fact & { id: string };
/** Every event view and briefing row is compared with every fact, so the number of facts is bounded. */
export const MAX_FACTS = 2000;
type AuditLike = { append(actor: string, action: string, data: unknown): unknown };

export function listFacts(db: DatabaseSync): StoredFact[] {
  return db.prepare("SELECT id, subject, value, role, confirmed_by, confirmed_at, expires_at FROM memory_facts ORDER BY confirmed_at DESC, id").all() as unknown as StoredFact[];
}

/** `input` is what the person typed; `by` must be built from their signed-in session. Confirming the same subject, value
 *  and role again replaces the earlier row, so a re-confirmed fact carries the newest person and date. */
export function addFact(db: DatabaseSync, audit: AuditLike, input: unknown, by: Confirmer, now: number): { fact: StoredFact } | { error: string } {
  const made = newFact(input, by, now);
  if ("error" in made) return made;
  const f = made.fact;
  const same = db.prepare("SELECT id FROM memory_facts WHERE subject=? AND value=? AND role=?").get(f.subject, f.value, f.role) as { id: string } | undefined;
  if (!same && (db.prepare("SELECT COUNT(*) AS n FROM memory_facts").get() as { n: number }).n >= MAX_FACTS) return { error: `there are already ${MAX_FACTS} facts: remove one first` };
  const id = same?.id ?? `fct_${randomBytes(8).toString("hex")}`;
  db.prepare("INSERT INTO memory_facts (id, subject, value, role, confirmed_by, confirmed_at, expires_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET confirmed_by=excluded.confirmed_by, confirmed_at=excluded.confirmed_at, expires_at=excluded.expires_at")
    .run(id, f.subject, f.value, f.role, f.confirmed_by, f.confirmed_at, f.expires_at);
  audit.append(f.confirmed_by, same ? "memory.reconfirmed" : "memory.added", { id, subject: f.subject, value: f.value, role: f.role, expires_at: f.expires_at });
  return { fact: { id, ...f } };
}

export function removeFact(db: DatabaseSync, audit: AuditLike, id: string, by: Confirmer): boolean {
  const f = db.prepare("SELECT subject, value, role FROM memory_facts WHERE id=?").get(id) as { subject: string; value: string; role: string } | undefined;
  if (!f) return false;
  db.prepare("DELETE FROM memory_facts WHERE id=?").run(id);
  audit.append(by.user, "memory.removed", { id, subject: f.subject, value: f.value, role: f.role });
  return true;
}
