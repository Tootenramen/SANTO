#!/usr/bin/env bash
# otto_lock.sh — concurrency control for the project. See 00_AGENT_BIBLE.md.
#
# TWO MECHANISMS:
#
#   1. CHECKOUTS (per path)  — "this map/folder/file is mine, nobody else touch it"
#        bash Tools/otto_lock.sh checkout Content/Maps/L_Hub.map  agent-a "hub layout"
#        bash Tools/otto_lock.sh check    Content/Maps/L_Hub.map  agent-b   # refuses, names agent-a
#        bash Tools/otto_lock.sh checkin  Content/Maps/L_Hub.map  agent-a
#        bash Tools/otto_lock.sh mine     agent-a
#
#   2. GLOBAL LOCKS (whole machine) — only one editor, one build, one asset writer at a time
#        bash Tools/otto_lock.sh take    editor agent-a "nightly run"
#        bash Tools/otto_lock.sh release editor agent-a
#
#   bash Tools/otto_lock.sh status                  # everything held, by whom, how old
#   bash Tools/otto_lock.sh break <name|path> "why" # only for something you are sure is stale
#
# EVERY AGENT MUST `check` A PATH BEFORE ITS FIRST WRITE TO IT, and `checkout` anything it will edit.
# Claims are by SUBTREE: checking out Content/Maps blocks Content/Maps/L_Hub.map, and vice versa,
# because a folder claim and a file claim inside it are the same conflict.
#
# State lives in .otto_locks/ (gitignored) — never committed, never shared between machines.
set -u
# 2026-09-28: a claim on a dot-path (.claude, .gitignore) is stored as a hidden file (.claude.claim). Without
# dotglob the *.claim globs below skip it, so the claim was invisible to status, check and checkout.
shopt -s dotglob

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="$ROOT/.otto_locks"
CO="$DIR/checkouts"
STALE_MIN=90
mkdir -p "$CO"

usage() { sed -n '2,26p' "${BASH_SOURCE[0]}"; exit 2; }
now() { date +%s; }
human() { date -d "@${1:-$(now)}" "+%Y-%m-%d %H:%M:%S" 2>/dev/null || date "+%Y-%m-%d %H:%M:%S"; }
age_min() { local t; t=$(sed -n 's/^epoch=//p' "$1" 2>/dev/null); [ -n "$t" ] && echo $(( ($(now)-t)/60 )) || echo 9999; }

# normalise a path: strip ./ and leading/trailing slashes, backslashes to slashes, no case folding
norm() { printf '%s' "$1" | tr '\\' '/' | sed -e 's#^\./##' -e 's#^/*##' -e 's#/*$##'; }
# encode a path as a filename
enc() { printf '%s' "$1" | sed 's#/#__#g'; }
dec() { printf '%s' "$1" | sed 's#__#/#g'; }

# do two normalised paths conflict? same, or one is an ancestor of the other
conflicts() { local a="$1" b="$2"; [ "$a" = "$b" ] || [ "${a#"$b"/}" != "$a" ] || [ "${b#"$a"/}" != "$b" ]; }

# find a conflicting claim; echoes "holder|path|age" and returns 0 if found
find_conflict() {
  local want="$1" skip_owner="${2:-}"
  shopt -s nullglob
  local f p h a
  for f in "$CO"/*.claim; do
    p=$(sed -n 's/^path=//p' "$f"); h=$(sed -n 's/^holder=//p' "$f"); a=$(age_min "$f")
    [ -n "$skip_owner" ] && [ "$h" = "$skip_owner" ] && continue
    if conflicts "$want" "$p"; then echo "$h|$p|$a"; return 0; fi
  done
  return 1
}

cmd="${1:-status}"; arg2="${2:-}"; arg3="${3:-}"; arg4="${4:-}"

case "$cmd" in

  checkout)
    [ -n "$arg2" ] && [ -n "$arg3" ] || usage
    p=$(norm "$arg2"); who="$arg3"; why="${arg4:-}"
    if c=$(find_conflict "$p" "$who"); then
      IFS='|' read -r h hp a <<<"$c"
      echo "REFUSED: '$p' conflicts with '$hp', checked out by '$h' (${a}m ago)."
      [ "$a" -ge "$STALE_MIN" ] && echo "         Older than ${STALE_MIN}m - if you are certain it is dead: break '$hp'"
      echo "         Do NOT edit it. Pick different work, or ask the coordinator."
      exit 1
    fi
    f="$CO/$(enc "$p").claim"
    { echo "path=$p"; echo "holder=$who"; echo "why=$why"; echo "epoch=$(now)"; echo "taken=$(human)"; } > "$f"
    echo "CHECKED OUT: '$p' -> $who. Nobody else may touch it until you check it in."
    ;;

  check)
    [ -n "$arg2" ] || usage
    p=$(norm "$arg2"); who="${arg3:-}"
    if c=$(find_conflict "$p" "$who"); then
      IFS='|' read -r h hp a <<<"$c"
      echo "BLOCKED: '$p' is covered by '$hp', held by '$h' (${a}m). DO NOT WRITE TO IT."
      exit 1
    fi
    if [ -n "$who" ] && find_conflict "$p" >/dev/null; then
      echo "OK: '$p' is yours ($who)."
    else
      echo "FREE: '$p' is not checked out. Check it out before your first write."
    fi
    ;;

  checkin|release-path)
    [ -n "$arg2" ] || usage
    p=$(norm "$arg2"); who="${arg3:-}"; f="$CO/$(enc "$p").claim"
    [ -e "$f" ] || { echo "'$p' was not checked out."; exit 0; }
    h=$(sed -n 's/^holder=//p' "$f")
    if [ -n "$who" ] && [ "$who" != "$h" ]; then
      echo "REFUSING: '$p' is held by '$h', not '$who'."; exit 1
    fi
    rm -f "$f"; echo "CHECKED IN: '$p' (was $h)"
    ;;

  mine)
    [ -n "$arg2" ] || usage
    shopt -s nullglob; got=0
    for f in "$CO"/*.claim; do
      [ "$(sed -n 's/^holder=//p' "$f")" = "$arg2" ] || continue
      got=1; printf "  %s  (%sm)\n" "$(sed -n 's/^path=//p' "$f")" "$(age_min "$f")"
    done
    [ "$got" -eq 0 ] && echo "  $arg2 holds no checkouts"
    ;;

  take)
    [ -n "$arg2" ] && [ -n "$arg3" ] || usage
    f="$DIR/$arg2.lock"
    if [ -e "$f" ]; then
      a=$(age_min "$f"); h=$(sed -n 's/^holder=//p' "$f")
      echo "LOCK BUSY: '$arg2' held by '$h' for ${a}m"; sed 's/^/    /' "$f"
      [ "$a" -ge "$STALE_MIN" ] && echo "    -> presumed STALE; verify nothing is running, then: break $arg2 \"why\""
      exit 1
    fi
    { echo "lock=$arg2"; echo "holder=$arg3"; echo "why=${arg4:-}"; echo "epoch=$(now)"; echo "taken=$(human)"; } > "$f"
    echo "LOCK TAKEN: '$arg2' by '$arg3' — release it before you finish."
    ;;

  release)
    [ -n "$arg2" ] || usage
    f="$DIR/$arg2.lock"
    [ -e "$f" ] || { echo "LOCK '$arg2' was not held."; exit 0; }
    h=$(sed -n 's/^holder=//p' "$f")
    if [ -n "$arg3" ] && [ "$arg3" != "$h" ]; then echo "REFUSING: '$arg2' held by '$h'."; exit 1; fi
    rm -f "$f"; echo "LOCK RELEASED: '$arg2' (was $h)"
    ;;

  break)
    [ -n "$arg2" ] || usage
    p=$(norm "$arg2"); broke=0
    for f in "$DIR/$arg2.lock" "$CO/$(enc "$p").claim"; do
      [ -e "$f" ] || continue
      { echo "broken=$(human)"; echo "reason=${arg3:-unspecified}"; cat "$f"; echo "--"; } >> "$DIR/broken.log"
      rm -f "$f"; broke=1; echo "BROKEN: $(basename "$f") (logged to .otto_locks/broken.log)"
    done
    [ "$broke" -eq 0 ] && echo "nothing held under '$arg2'"
    ;;

  status)
    shopt -s nullglob; got=0
    echo "== global locks =="
    for f in "$DIR"/*.lock; do
      got=1; a=$(age_min "$f")
      printf "  HELD %-8s by %-20s %sm%s\n" "$(basename "$f" .lock)" "$(sed -n 's/^holder=//p' "$f")" "$a" \
        "$([ "$a" -ge "$STALE_MIN" ] && echo '  <-- STALE?')"
    done
    [ "$got" -eq 0 ] && echo "  none — editor, build and asset writes are free"
    got=0
    echo "== checkouts =="
    for f in "$CO"/*.claim; do
      got=1; a=$(age_min "$f")
      printf "  %-52s %-18s %sm%s\n" "$(sed -n 's/^path=//p' "$f")" "$(sed -n 's/^holder=//p' "$f")" "$a" \
        "$([ "$a" -ge "$STALE_MIN" ] && echo '  <-- STALE?')"
    done
    [ "$got" -eq 0 ] && echo "  none — every path is free"
    echo
    echo "running: $(ps -W 2>/dev/null | grep -icE 'AppRunner|AppBuildTool|cl\.exe') app/build processes"
    ;;

  *) usage ;;
esac
