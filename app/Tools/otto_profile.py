"""otto_profile.py - the project profile every OTTO hook reads. One source of truth for the defaults.

A project says in Tools/otto_profile.json which commands launch things (and are therefore gated by context budget),
which tools build, and what the dashboards should watch. The hooks know nothing about any engine or language.

Keys (all optional; a key with the wrong type is ignored and reported, never raised):
  name              free text
  launch_pct        context % below which gated launches are refused (int/float). Env OTTO_LAUNCH_PCT overrides.
  gated_scripts     substrings of command text that name a gated verification / launch script
  gated_patterns    regexes (case-insensitive) for gated launches that are not scripts, e.g. "-game"
  glob_prefixes     a command naming <prefix>...<glob char> is refused (a glob can expand into a gated script)
  build_tools       lowercase base names / stems of tools that build; they need the build lock
  build_neutral     {"tools": [...], "flags": [...]}: for those tools the flags are build flags, not launches
  watch_processes   process-name patterns the terminal dashboard / report show as "running"
  watch_build_regex command-line regex marking a build process in the dashboard
  watch_label       what to call the watched app in the dashboard
  paused_message    sentence appended when a write hits a paused path
"""
import json
import os

DEFAULT_PROFILE = {
    "name": "generic",
    "launch_pct": 3,
    "gated_scripts": ["otto_verify", "otto_soak", "otto_stills", "otto_selftest"],
    "gated_patterns": [],
    "glob_prefixes": ["otto_"],
    "build_tools": ["make", "msbuild", "cmake", "gradle", "mvn", "cargo", "dotnet", "xcodebuild", "build.sh", "build.bat"],
    "build_neutral": {"tools": [], "flags": []},
    "watch_processes": [],
    "watch_build_regex": "",
    "watch_label": "app",
    "paused_message": "work in these paths is on hold",
}


def load_profile(root):
    """(profile, error). error is '' when the profile loaded or does not exist."""
    prof = json.loads(json.dumps(DEFAULT_PROFILE))
    path = os.path.join(root, "Tools", "otto_profile.json")
    if not os.path.exists(path):
        return prof, ""
    bad = []
    try:
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
        if not isinstance(data, dict):
            raise ValueError("profile must be a JSON object")
        for k, v in data.items():
            if k.startswith("_"):
                continue
            if k not in DEFAULT_PROFILE:
                bad.append("unknown key %r" % k)
            elif isinstance(DEFAULT_PROFILE[k], bool) or type(v) is not type(DEFAULT_PROFILE[k]):
                if not (k == "launch_pct" and isinstance(v, (int, float)) and not isinstance(v, bool)):
                    bad.append("%r has the wrong type" % k)
                    continue
                prof[k] = v
            else:
                prof[k] = v
    except Exception as e:
        return prof, "otto_profile.json unreadable (%s): defaults in force" % e
    return prof, ("otto_profile.json: " + "; ".join(bad) + " (ignored)") if bad else ""
