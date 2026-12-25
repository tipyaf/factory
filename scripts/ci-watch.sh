#!/bin/bash
# CI-WATCH.
# Compares the open-PR CI state of tipyaf/factory with the last recorded state
# and prints ready-to-append coordination lines on stdout ("[local] CI ...").
# It NEVER writes to the coordination log; the session that runs it reviews and appends.
# State file: ci-state.json in the folder FACTORY_REPORTS (rewritten each pass).
# Exit 0 = pass done (delta lines may be empty = no change), 1 = fetch failed, 2 = FACTORY_REPORTS is not set.
set -euo pipefail

REPO=tipyaf/factory
REPORTS=${FACTORY_REPORTS:-}
[ -n "$REPORTS" ] || { echo "ci-watch: FACTORY_REPORTS is not set" >&2; exit 2; }
STATE="$REPORTS/ci-state.json"
STATE_TMP="$REPORTS/.ci-state.tmp"
NOW=$(date -u +%Y-%m-%dT%H:%MZ)

mkdir -p "$REPORTS"
# A plain mktemp ignores TMPDIR on macOS, and the command sandbox lets a command write in TMPDIR only.
NEW=$(mktemp "${TMPDIR:-/tmp}/ci-watch.XXXXXX")
OLD=$(mktemp "${TMPDIR:-/tmp}/ci-watch.XXXXXX")
trap 'rm -f "$NEW" "$OLD" "$STATE_TMP"' EXIT

gh pr list --repo "$REPO" --state open \
  --json number,title,headRefOid,mergeable,statusCheckRollup > "$NEW"

if [ -f "$STATE" ]; then
  cp "$STATE" "$OLD"
else
  echo '{"prs":{}}' > "$OLD"
fi

STATE_TMP="$STATE_TMP" node -e '
const fs = require("fs");
const [newF, oldF, now] = process.argv.slice(1);
const nw = JSON.parse(fs.readFileSync(newF, "utf8"));
const od = JSON.parse(fs.readFileSync(oldF, "utf8"));
const oprs = od.prs || {};
const cur = {};
const lines = [];
const stamp = now + " [local]";
for (const p of nw) {
  const n = String(p.number);
  const sha7 = p.headRefOid.slice(0, 7);
  const checks = {};
  for (const c of (p.statusCheckRollup || [])) {
    const name = c.name || c.context || "unknown";
    checks[name] = c.conclusion || c.state || c.status || "PENDING";
  }
  cur[n] = { head: p.headRefOid, mergeable: p.mergeable, title: p.title, checks };
  const old = oprs[n];
  if (!old) {
    const summ = Object.entries(checks).map(([k, v]) => k + "=" + v).join(", ") || "no checks yet";
    lines.push(stamp + " CI #" + n + " " + sha7 + " baseline at watch start: mergeable=" + p.mergeable + ", checks: " + summ);
    continue;
  }
  if (old.head !== p.headRefOid) {
    lines.push(stamp + " CI #" + n + " " + sha7 + " head moved " + String(old.head).slice(0, 7) + " -> " + sha7);
  }
  if (old.mergeable !== p.mergeable) {
    lines.push(stamp + " CI #" + n + " " + sha7 + " mergeable " + old.mergeable + " -> " + p.mergeable);
  }
  const names = new Set([...Object.keys(old.checks || {}), ...Object.keys(checks)]);
  for (const name of names) {
    const a = (old.checks || {})[name];
    const b = checks[name];
    if (a !== b) {
      lines.push(stamp + " CI #" + n + " " + sha7 + " " + name + ": " + (b === undefined ? "REMOVED" : b) + (a === undefined ? "" : " (was " + a + ")"));
    }
  }
}
for (const n of Object.keys(oprs)) {
  if (cur[n]) continue;
  lines.push(stamp + " CI #" + n + " " + String(oprs[n].head).slice(0, 7) + " left the open list (merged or closed since last pass)");
}
fs.writeFileSync(process.env.STATE_TMP, JSON.stringify({ generated: now, prs: cur }, null, 1));
if (lines.length) console.log(lines.join("\n"));
' "$NEW" "$OLD" "$NOW"

mv -f "$STATE_TMP" "$STATE"
