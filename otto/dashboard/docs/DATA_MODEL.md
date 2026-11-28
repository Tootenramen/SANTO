# Data model

Database: `%LOCALAPPDATA%\ProjMissionControl\mission-control.sqlite` (demo mode: `demo.sqlite`).
Schema source: `server/db/migrations.ts` (append-only; `schema_version` records what ran).

## The normalized event (`events`)

| Column | Meaning |
|---|---|
| `id` | stable id = sha256(source, source_event_id)[0..32] — re-ingesting the same thing never duplicates |
| `project_id` | `project` |
| `source_id`, `source_event_id` | which adapter, and its own key for the thing (commit hash, `logId:line`, `sessionId:tool_use_id`…) |
| `type`, `schema_version` | e.g. `git.commit`, `backlog.ticked`, `nightly.red`, `app.started`, `claude.file_edit`, `lock.stale` |
| `occurred_at` | UTC ISO time the thing happened (sources that stamp local time are converted) |
| `ingested_at` | UTC ISO time Mission Control recorded it (latency = ingested − occurred) |
| `actor` | person/agent/tool (`DIRECTOR`, `OTTO`, `otto_verify.sh`, a `[ProjTag]`) |
| `title`, `summary` | redacted, bounded text |
| `severity` | debug · info · notice · warning · error · critical |
| `status` | active · completed · failed · stale · unknown |
| `provenance`, `confidence` | OBSERVED · INFERRED · MANUAL, 0–1 |
| `sensitivity`, `redactions` | `sensitive` for prompts/commands; how many secrets were removed |
| `workstream` | derived from config rules (path prefix → name) or the BACKLOG section |
| `payload_json` | typed details (redacted) |
| `source_ref_json` | `{file, line}` · `{commit}` · `{folder}` · `{url}` · `note` |
| `content_hash` | sha256 of file content where applicable |

## Links (`links`)

`from_kind/from_id → to_kind/to_id` with `method`, `detail`, `confidence`. Methods in use:
`hash_in_backlog` (BACKLOG cites a commit), `hash_in_report` (RESULTS.md "tree clean at <hash>"),
`path_in_message` (commit message names an evidence folder), `backlog_diff` (a commit's BACKLOG change
ticked/added an item), `touches_file`, `same_transcript`, `same_file`, `manual`.

## Project mirrors (rebuildable from sources)

| Table | Contents |
|---|---|
| `commits`, `commit_files` | metadata, proof line, numstat, binary/LFS flags |
| `file_state`, `file_hash_history` | last seen size/mtime/hash per watched path; every distinct hash (revert detection) |
| `doc_snapshots`, `doc_sections` | every distinct version of each authority doc; sections with status tags |
| `backlog_sections`, `backlog_items` | parsed BACKLOG.md (item key = section + title slug) |
| `harness_runs`, `selftest_counts` | nightly and harness results with exact check counts |
| `artifacts` | evidence files: size, mtime, sha256 or reason not hashed, dimensions, suspect + reason, caption/tags (app-only) |
| `sessions` | Claude session metadata, counts, tokens (only where recorded), relevance + reason, redacted excerpts |
| `memory_files`, `memory_revisions` | memory frontmatter and every revision seen |
| `locks` | lock/claim history incl. release times and stale notification |
| `decisions` | open [DIRECTOR] items + numbered report decisions (+ manual) with recommendation, options, ASK FIRST tags |

## First-class app records (not rebuildable — back these up)

| Table | Contents |
|---|---|
| `journal`, `journal_revisions` | your entries; every edit, hide and restore is a revision |
| `decision_answers` | your answers, rationale, export commit |
| `card_meta`, `card_history`, `board_columns`, `saved_filters` | app-only board fields with undoable history |
| `audit_log`, `action_plans`, `grants` | every planned/approved action, exact command, output, commit |
| `assistant_log`, `assistant_feedback` | questions, cited answers, cost, your corrections/dismissals |
| `notifications`, `ui_state`, `cursors` | inbox, last visit/read markers, ingestion offsets |

## Search

`search_fts` (FTS5) + `search_refs` (kind, ref → rowid) so re-indexing replaces rows. Kinds: event, commit,
backlog, decision, journal, doc, artifact, session, memory, nightly, report, cardnote. Queries are tokenised
and quoted before MATCH, so FTS syntax cannot be injected.
