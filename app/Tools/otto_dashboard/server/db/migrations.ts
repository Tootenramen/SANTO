// Schema migrations. Append only; never edit a shipped migration. Each runs in a transaction and the
// database is copied aside before any pending migration runs, so a failure rolls back AND leaves a backup.

export const MIGRATIONS: Array<{ version: number; name: string; sql: string }> = [
  {
    version: 1,
    name: 'initial',
    sql: `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE sources (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'unknown', detail TEXT, last_success_at TEXT, last_attempt_at TEXT,
  last_error TEXT, items INTEGER DEFAULT 0, coverage_json TEXT, limitations TEXT
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'project',
  source_id TEXT NOT NULL,
  source_event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  occurred_at TEXT NOT NULL,
  ingested_at TEXT NOT NULL,
  actor TEXT,
  title TEXT NOT NULL,
  summary TEXT,
  severity TEXT NOT NULL DEFAULT 'info',
  status TEXT,
  provenance TEXT NOT NULL DEFAULT 'OBSERVED',
  confidence REAL NOT NULL DEFAULT 1.0,
  sensitivity TEXT NOT NULL DEFAULT 'normal',
  redactions INTEGER NOT NULL DEFAULT 0,
  workstream TEXT,
  payload_json TEXT,
  source_ref_json TEXT,
  content_hash TEXT
);
CREATE UNIQUE INDEX ix_events_source ON events(source_id, source_event_id);
CREATE INDEX ix_events_time ON events(occurred_at DESC);
CREATE INDEX ix_events_type ON events(type, occurred_at DESC);
CREATE INDEX ix_events_sev ON events(severity, occurred_at DESC);
CREATE INDEX ix_events_ingested ON events(ingested_at DESC);

CREATE TABLE links (
  id TEXT PRIMARY KEY, from_kind TEXT NOT NULL, from_id TEXT NOT NULL, to_kind TEXT NOT NULL, to_id TEXT NOT NULL,
  method TEXT NOT NULL, detail TEXT, confidence REAL NOT NULL DEFAULT 1.0, created_at TEXT NOT NULL
);
CREATE INDEX ix_links_from ON links(from_kind, from_id);
CREATE INDEX ix_links_to ON links(to_kind, to_id);

CREATE TABLE cursors (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE commits (
  hash TEXT PRIMARY KEY, parents TEXT, author_name TEXT, author_email TEXT, authored_at TEXT, committed_at TEXT,
  subject TEXT, body TEXT, proof_line TEXT, files_changed INTEGER, insertions INTEGER, deletions INTEGER,
  binary_files INTEGER, lfs_files INTEGER, refs TEXT, is_merge INTEGER DEFAULT 0
);
CREATE INDEX ix_commits_time ON commits(committed_at DESC);
CREATE TABLE commit_files (
  hash TEXT NOT NULL, path TEXT NOT NULL, old_path TEXT, additions INTEGER, deletions INTEGER,
  is_binary INTEGER DEFAULT 0, is_lfs INTEGER DEFAULT 0, PRIMARY KEY (hash, path)
);
CREATE INDEX ix_commit_files_path ON commit_files(path);

CREATE TABLE file_state (
  path TEXT PRIMARY KEY, size INTEGER, mtime_ms REAL, sha256 TEXT, kind TEXT, vendor INTEGER DEFAULT 0,
  metadata_only INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0, last_event_id TEXT, updated_at TEXT
);
CREATE TABLE file_hash_history (path TEXT NOT NULL, sha256 TEXT NOT NULL, first_event_id TEXT, seen_at TEXT, PRIMARY KEY (path, sha256));

CREATE TABLE doc_snapshots (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, sha256 TEXT NOT NULL, taken_at TEXT NOT NULL, content TEXT NOT NULL,
  git_commit TEXT, git_author TEXT
);
CREATE INDEX ix_doc_snap ON doc_snapshots(path, taken_at DESC);
CREATE TABLE doc_sections (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, snapshot_sha TEXT NOT NULL, ord INTEGER, level INTEGER, heading TEXT,
  anchor TEXT, status_tags TEXT, line_start INTEGER, line_end INTEGER, body TEXT
);
CREATE INDEX ix_doc_sections ON doc_sections(path, ord);

CREATE TABLE backlog_items (
  key TEXT PRIMARY KEY, snapshot_sha TEXT NOT NULL, section_key TEXT, section_title TEXT, section_kind TEXT,
  ord INTEGER, checked INTEGER, title TEXT, text TEXT, cd INTEGER, cd_open INTEGER, cd_answered_on TEXT,
  proof TEXT, evidence_json TEXT, dates_json TEXT, hashes_json TEXT, line_start INTEGER, line_end INTEGER,
  first_seen TEXT, checked_seen_at TEXT, present INTEGER DEFAULT 1
);
CREATE TABLE backlog_sections (
  key TEXT PRIMARY KEY, snapshot_sha TEXT, ord INTEGER, kind TEXT, title TEXT, heading TEXT, status_note TEXT, proof_line TEXT, line INTEGER
);

CREATE TABLE card_meta (item_key TEXT PRIMARY KEY, column_id TEXT, labels_json TEXT, notes TEXT, owner TEXT, deps_json TEXT, updated_at TEXT);
CREATE TABLE card_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, item_key TEXT NOT NULL, at TEXT NOT NULL, field TEXT NOT NULL,
  old_value TEXT, new_value TEXT, undone INTEGER DEFAULT 0
);
CREATE TABLE board_columns (id TEXT PRIMARY KEY, title TEXT NOT NULL, ord INTEGER NOT NULL, custom INTEGER DEFAULT 0);
CREATE TABLE saved_filters (id TEXT PRIMARY KEY, view TEXT, name TEXT, query_json TEXT, created_at TEXT);

CREATE TABLE journal (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL, author_kind TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  occurred_at TEXT NOT NULL, workstream TEXT, tags_json TEXT, refs_json TEXT, rev INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT, generated_from_json TEXT
);
CREATE INDEX ix_journal_time ON journal(occurred_at DESC);
CREATE TABLE journal_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, journal_id TEXT NOT NULL, rev INTEGER NOT NULL, at TEXT NOT NULL,
  title TEXT, body TEXT, author TEXT, author_kind TEXT, reason TEXT
);

CREATE TABLE decisions (
  id TEXT PRIMARY KEY, origin TEXT NOT NULL, source_ref_json TEXT, raised_at TEXT, question TEXT NOT NULL,
  recommendation TEXT, options_json TEXT, tags_json TEXT, context TEXT, status TEXT NOT NULL DEFAULT 'open',
  present INTEGER DEFAULT 1, first_seen TEXT
);
CREATE TABLE decision_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, decision_id TEXT NOT NULL, at TEXT NOT NULL, answer TEXT NOT NULL,
  rationale TEXT, exported_commit TEXT, exported_at TEXT
);

CREATE TABLE artifacts (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, root TEXT, folder TEXT, kind TEXT, ext TEXT, size INTEGER, mtime_ms REAL,
  sha256 TEXT, hash_note TEXT, width INTEGER, height INTEGER, suspect INTEGER DEFAULT 0, suspect_reason TEXT,
  captured_at TEXT, task TEXT, caption TEXT, tags_json TEXT, thumb TEXT, present INTEGER DEFAULT 1, first_seen TEXT
);
CREATE INDEX ix_artifacts_folder ON artifacts(folder);

CREATE TABLE harness_runs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, folder TEXT NOT NULL, stamp TEXT, occurred_at TEXT, verdict TEXT,
  passed INTEGER, failed INTEGER, checks_json TEXT, commit_ref TEXT, report_present INTEGER DEFAULT 0, title TEXT
);
CREATE INDEX ix_harness_time ON harness_runs(kind, occurred_at DESC);
CREATE TABLE selftest_counts (
  run_id TEXT NOT NULL, test TEXT NOT NULL, checks INTEGER, verdict TEXT, line TEXT, occurred_at TEXT, PRIMARY KEY (run_id, test)
);

CREATE TABLE log_files (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, header TEXT, opened_local TEXT, first_utc TEXT, last_utc TEXT,
  bytes INTEGER DEFAULT 0, lines INTEGER DEFAULT 0, closed INTEGER DEFAULT 0, updated_at TEXT
);
CREATE TABLE log_groups (
  signature TEXT PRIMARY KEY, category TEXT, severity TEXT, sample TEXT, count INTEGER DEFAULT 0,
  first_seen TEXT, last_seen TEXT, files_json TEXT, first_ref_json TEXT, last_ref_json TEXT
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY, slug TEXT, file TEXT, cwd TEXT, title TEXT, started_at TEXT, last_at TEXT, entrypoint TEXT,
  version TEXT, model TEXT, user_turns INTEGER DEFAULT 0, assistant_msgs INTEGER DEFAULT 0, tool_calls INTEGER DEFAULT 0,
  tool_errors INTEGER DEFAULT 0, sidechain_msgs INTEGER DEFAULT 0, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0,
  cache_read_tokens INTEGER DEFAULT 0, cache_create_tokens INTEGER DEFAULT 0, relevant INTEGER DEFAULT 0, relevance TEXT,
  first_prompt TEXT, last_text TEXT, files_touched_json TEXT, commands INTEGER DEFAULT 0, bytes INTEGER DEFAULT 0
);
CREATE INDEX ix_sessions_last ON sessions(last_at DESC);

CREATE TABLE memory_files (path TEXT PRIMARY KEY, name TEXT, description TEXT, type TEXT, sha256 TEXT, first_seen TEXT, last_changed TEXT, deleted INTEGER DEFAULT 0);
CREATE TABLE memory_revisions (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, sha256 TEXT, at TEXT NOT NULL, content TEXT, change TEXT);

CREATE TABLE locks (
  key TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT, path TEXT, holder TEXT, why TEXT, epoch INTEGER, taken TEXT,
  first_seen TEXT, last_seen TEXT, released_at TEXT, stale_notified INTEGER DEFAULT 0, active INTEGER DEFAULT 1
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, action TEXT NOT NULL, target TEXT, command TEXT,
  status TEXT NOT NULL, approved_at TEXT, finished_at TEXT, exit_code INTEGER, output TEXT, commit_hash TEXT, detail_json TEXT
);
CREATE TABLE action_plans (id TEXT PRIMARY KEY, created_at TEXT, kind TEXT, params_json TEXT, plan_json TEXT, status TEXT, expires_at TEXT, audit_id INTEGER);
CREATE TABLE grants (id TEXT PRIMARY KEY, kind TEXT NOT NULL, scope TEXT, created_at TEXT, expires_at TEXT);

CREATE TABLE assistant_log (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, question TEXT, provider TEXT, context_json TEXT, answer_json TEXT,
  cost_usd REAL DEFAULT 0, status TEXT, error TEXT
);
CREATE TABLE assistant_feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, key TEXT, verdict TEXT, note TEXT);

CREATE TABLE notifications (id TEXT PRIMARY KEY, at TEXT NOT NULL, kind TEXT, title TEXT, body TEXT, event_id TEXT, delivered TEXT, read_at TEXT);
CREATE TABLE ui_state (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);

CREATE VIRTUAL TABLE search_fts USING fts5(
  kind UNINDEXED, ref UNINDEXED, title, body, at UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TABLE search_refs (kind TEXT NOT NULL, ref TEXT NOT NULL, rowid_fts INTEGER NOT NULL, PRIMARY KEY (kind, ref));
`,
  },
  {
    // measured on 1,000,000 events: filter-by-source 570 ms and deep cursor pages 330 ms without these
    version: 2,
    name: 'event-query-indexes',
    sql: `
CREATE INDEX IF NOT EXISTS ix_events_source_time ON events(source_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_events_time_id ON events(occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_events_workstream_time ON events(workstream, occurred_at DESC);
`,
  },
  {
    // Engine-health tables (log groups, crash resolutions) from the original build. Kept so the version history is
    // unbroken; version 4 drops them: the universal edition has no engine integration.
    version: 3,
    name: 'engine-health-resolved',
    sql: `
ALTER TABLE log_groups ADD COLUMN resolved_at TEXT;
ALTER TABLE log_groups ADD COLUMN resolved_note TEXT;
CREATE TABLE resolved_crashes (folder TEXT PRIMARY KEY, resolved_at TEXT NOT NULL, note TEXT);
`,
  },
  {
    version: 4,
    name: 'drop-engine-health',
    sql: `
DROP TABLE IF EXISTS resolved_crashes;
DROP TABLE IF EXISTS log_groups;
DROP TABLE IF EXISTS log_files;
`,
  },
];
