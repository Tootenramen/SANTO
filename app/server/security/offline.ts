// "Stop the service first", enforced (security). server/main.ts holds an exclusive SQLite lock on <data>/instance.lock for as
// long as it runs, and the operating system drops it when the process ends. An offline tool takes the same lock for the
// length of its work: while a server runs on that data it is refused, and a server cannot start halfway through it.
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Run `work` only while no server runs on `dataDir`. A tenant's folder (<data>/tenants/<id>) is served by the server that
 *  holds <data>, so that lock is taken too. */
export function whileStopped<T>(dataDir: string, work: () => T): T {
  const dir = resolve(dataDir), parent = dirname(dir);
  const dirs = basename(parent) === "tenants" ? [dir, dirname(parent)] : [dir];
  const held: DatabaseSync[] = [];
  try {
    for (const d of dirs) {
      if (!existsSync(d)) continue; // the tool says what is missing itself
      const lock = new DatabaseSync(join(d, "instance.lock"));
      held.push(lock);
      try { lock.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE"); }
      catch (e) {
        if (!/locked|busy/i.test((e as Error).message)) throw e;
        throw new Error(`SANTO is running on the data in ${d} (or another offline tool is working on it): stop it first. Nothing was changed`);
      }
    }
    return work();
  } finally { for (const lock of held) lock.close(); }
}
