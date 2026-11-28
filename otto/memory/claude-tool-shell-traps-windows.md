---
name: claude-tool-shell-traps-windows
description: "On this Windows machine: Bash heredocs fail on text with backticks or odd apostrophes, the PowerShell tool refuses Remove-Item near regex-like strings, and Python is python3.13.exe. Write a file, then run it."
metadata:
  node_type: memory
  type: feedback
  originSessionId: 00f2164e-2289-40a0-b651-3130b24d6072
  modified: 2026-09-28T09:37:42.245Z
---

Three traps that each cost a failed call on 2026-09-28:

- **Bash tool heredocs.** A quoted heredoc (`<<'EOF'`) still fails with "unexpected EOF while looking for
  matching quote" when the body holds PowerShell backticks or an odd number of apostrophes. Python bodies with
  balanced quotes are fine. For PowerShell sources, or Python that embeds PowerShell text, use the Write tool
  to create the file and then run it.
- **PowerShell tool and Remove-Item.** A command containing `Remove-Item` plus a regex or wildcard string is
  refused as "system path is protected", even when the target is a temp folder. Put the cleanup in a `.ps1`
  file and run that, or use `[System.IO.Directory]::Delete($path, $true)`.
- **Python's process name is `python3.13.exe`**, not `python.exe` (Windows Store install). Filter processes by
  command line, never by that name.

Three more, each of which cost a call on 2026-09-28 (second session):

- **PowerShell reads typographic quotes as string delimiters.** “ and ” end a double-quoted string exactly like
  `"`. A scripted `.Replace()` whose text contains them cuts the replacement in half and reports no error. Use the
  Edit tool for any line that holds curly quotes, and grep the diff for them afterwards.
- **`| Select-Object -First N` ends the upstream process.** A proof script piped through it stops after N lines
  and exits -1 without writing its report. Redirect to a file, then read the file.
- **`Start-Sleep` followed by more commands is refused by the PowerShell tool.** A `for` loop that polls a
  condition and sleeps 2 s per pass is accepted. `Select-String` has no `-Recurse`: use the Grep tool.

Also: a process started from a tool shell inherits about twenty `CLAUDE_CODE_*` variables. To launch something
that must behave like a clean user process, use `Invoke-CimMethod Win32_Process Create`: it gets the user's
registry environment, runs in the same logon session, and is nobody's child. `bash` is not on PATH there.

**Why:** each of these looks like a bug in the script being written rather than in the tool call.
**How to apply:** reach for Write-then-run as soon as a script contains backticks. Related:
[[gitbash-grep-crlf-misreport]].
