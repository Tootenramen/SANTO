#!/usr/bin/env python
"""otto_cost.py - token and cost accounting per OTTO session. One CSV row per session, idempotent, never raises.

    python Tools/otto_cost.py --transcript <session.jsonl> --category <id> --session <id> [--csv Saved/otto_cost.csv]
    python Tools/otto_cost.py --summary [--csv Saved/otto_cost.csv]

Reads a Claude Code transcript (JSONL). Each assistant message carries message.usage; the same message id can be
written more than once while it streams, so the LAST usage per message id wins. Prices come from
Tools/otto_pricing.json (USD per million tokens, keyed by a model-name prefix). The shipped file has no prices: OTTO
does not invent them. With no price the row's usd_estimate is 0 and the dashboard says so.
"""
import argparse
import csv
import json
import os
import sys
import time

FIELDS = ["timestamp", "category", "session", "model", "input_tokens", "output_tokens",
          "cache_read_tokens", "cache_write_tokens", "usd_estimate"]


def load_pricing(path):
    try:
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
        return {k: v for k, v in data.items() if isinstance(v, dict) and not k.startswith("_")}
    except Exception:
        return {}


def price_for(model, pricing):
    best = None
    for prefix, p in pricing.items():
        if model.startswith(prefix) and (best is None or len(prefix) > len(best[0])):
            best = (prefix, p)
    return best[1] if best else None


def read_usage(transcript):
    """-> (usage_by_message_id, model). usage is the LAST seen for each id."""
    by_id = {}
    model = ""
    with open(transcript, encoding="utf-8", errors="replace") as f:
        for n, line in enumerate(f):
            line = line.strip()
            if not line or line[0] != "{":
                continue
            try:
                o = json.loads(line)
            except ValueError:
                continue
            m = o.get("message") if isinstance(o, dict) else None
            if not isinstance(m, dict):
                continue
            u = m.get("usage")
            if not isinstance(u, dict):
                continue
            mid = m.get("id") or ("line%d" % n)
            by_id[mid] = u
            model = m.get("model") or model
    return by_id, model


def total(by_id):
    t = {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0}
    for u in by_id.values():
        t["input"] += int(u.get("input_tokens") or 0)
        t["output"] += int(u.get("output_tokens") or 0)
        t["cache_read"] += int(u.get("cache_read_input_tokens") or 0)
        t["cache_write"] += int(u.get("cache_creation_input_tokens") or 0)
    return t


def already_recorded(csv_path, session):
    try:
        with open(csv_path, encoding="utf-8", newline="") as f:
            return any(r.get("session") == session for r in csv.DictReader(f))
    except FileNotFoundError:
        return False


def record(transcript, category, session, csv_path, pricing_path):
    by_id, model = read_usage(transcript)
    if not by_id:
        return "no usage found"
    if already_recorded(csv_path, session):
        return "already recorded"
    t = total(by_id)
    p = price_for(model, load_pricing(pricing_path))
    usd = 0.0
    if p:
        usd = (t["input"] * float(p.get("input", 0)) + t["output"] * float(p.get("output", 0)) +
               t["cache_read"] * float(p.get("cache_read", 0)) + t["cache_write"] * float(p.get("cache_write", 0))) / 1e6
    os.makedirs(os.path.dirname(os.path.abspath(csv_path)), exist_ok=True)
    new = not os.path.exists(csv_path)
    with open(csv_path, "a", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(FIELDS)
        w.writerow([time.strftime("%Y-%m-%dT%H:%M:%S"), category, session, model, t["input"], t["output"],
                    t["cache_read"], t["cache_write"], round(usd, 4)])
    return "recorded %d in / %d out / %d cache-read tokens, $%.4f" % (t["input"], t["output"], t["cache_read"], usd)


def summary(csv_path):
    rows = []
    try:
        with open(csv_path, encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
    except FileNotFoundError:
        pass
    per = {}
    for r in rows:
        c = per.setdefault(r.get("category") or "-", {"sessions": 0, "input": 0, "output": 0, "usd": 0.0})
        c["sessions"] += 1
        c["input"] += int(float(r.get("input_tokens") or 0))
        c["output"] += int(float(r.get("output_tokens") or 0))
        c["usd"] += float(r.get("usd_estimate") or 0)
    return per


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--transcript")
    ap.add_argument("--category", default="default")
    ap.add_argument("--session", default="")
    ap.add_argument("--csv", default=os.path.join("Saved", "otto_cost.csv"))
    ap.add_argument("--pricing", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "otto_pricing.json"))
    ap.add_argument("--summary", action="store_true")
    a = ap.parse_args()
    try:
        if a.summary:
            for k, v in sorted(summary(a.csv).items()):
                print("%-24s sessions=%d input=%d output=%d usd=%.2f" % (k, v["sessions"], v["input"], v["output"], v["usd"]))
            return 0
        if not a.transcript:
            print("--transcript or --summary required")
            return 2
        print(record(a.transcript, a.category, a.session or os.path.basename(a.transcript), a.csv, a.pricing))
        return 0
    except Exception as e:                      # accounting must never take a loop down
        print("otto_cost: %s" % e)
        return 0


if __name__ == "__main__":
    sys.exit(main())
