#!/usr/bin/env bash
# One command, one verdict. Runs the test suite and writes evidence to Saved/verify/<stamp>/. Exit 0 = GREEN.
cd "$(dirname "$0")/.." || exit 2
stamp=$(date +%Y%m%d-%H%M%S)
out="Saved/verify/$stamp"
mkdir -p "$out"
npm test >"$out/npm-test.txt" 2>&1
code=$?
pass=$(grep -E '^ℹ pass' "$out/npm-test.txt" | awk '{print $3}')
fail=$(grep -E '^ℹ fail' "$out/npm-test.txt" | awk '{print $3}')
if [ $code -eq 0 ]; then verdict=GREEN; else verdict=RED; fi
{
  echo "verdict: $verdict"
  echo "pass: ${pass:-?}  fail: ${fail:-?}"
  echo "time: $(date -Iseconds)"
  echo "head: $(git rev-parse --short HEAD 2>/dev/null)"
} | tee "$out/RESULT.md"
exit $code
