#!/usr/bin/env python3
"""
offline_audit — the MUTATION COVERAGE MATRIX (Offline-First Transformation, Part D1).

WHY THIS REBUILD (2027-01-01): the previous script hard-coded an absolute
`/home/z/my-project/src` root and an 11-name copy of the queue registry, so it
reported ZERO call sites on a tree that holds hundreds. This version resolves
the repository from its own location, reads the queue registry LIVE from
`src/hooks/useOfflineQueue.ts` (one source of truth — no second list to drift),
scans every Convex write/read call form in `src/`, and classifies every site
against the Part D3 operation classes:

  QUEUED             registered in the outbox AND reached through the offline
                     write path (useOfflineQueue, or DataProvider's
                     addItem/updateItem/deleteItem offline helpers)
  REGISTERED_DIRECT  registered, but THIS call site invokes the mutation
                     directly and bypasses the queue (highest-value wiring
                     target; or an explicit online-only decision)
  PRIVILEGED         founder / admin / identity / entitlement / session writes
                     — must remain online (never queued without a security design)
  CONNECTIVITY       uploads, messaging, payments, email/SMS/WhatsApp gateways
  CONDITIONAL        core domain record — queueable ONLY with a stable idempotency
                     key (creates) or a base updatedAt (updates) + conflict
                     detection; the explicit Stage-3 wiring backlog
  ONLINE_ONLY        reviewed in scripts/offline_mutation_policy.json (module
                     rules, name overrides, site overrides) — must stay connected
  UNCLASSIFIED       no decision recorded yet — needs one (count is the to-do)

It also flags call sites with no visible error handling within a few lines
(the original "silent failure" concern). This is a code-inspection audit
(grep + read): it does NOT execute anything. `--json` emits the machine
record; `--fail-unclassified` exits 1 when any site is UNCLASSIFIED (not
wired into CI yet — enable once the first matrix is reviewed).
"""

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
REGISTRY_FILE = SRC / "hooks" / "useOfflineQueue.ts"
POLICY_FILE = Path(__file__).resolve().parent / "offline_mutation_policy.json"

# ─── Call forms ─────────────────────────────────────────────────────────────
RE_USEMUTATION = re.compile(r"useMutation\(\s*api\.(\w+)\.(\w+)\s*[,)]")
RE_USEACTION = re.compile(r"useAction\(\s*api\.(\w+)\.(\w+)\s*[,)]")
RE_CLIENT_MUTATION = re.compile(r"\.mutation\(\s*api\.(\w+)\.(\w+)")
RE_CLIENT_ACTION = re.compile(r"\.action\(\s*api\.(\w+)\.(\w+)")

# DataProvider's offline-aware generic write helpers (they queue when offline).
RE_PROVIDER_WRITE = re.compile(r"\b(addItem|updateItem|deleteItem)\(")
RE_OFFLINE_QUEUE_IMPORT = re.compile(r"\buseOfflineQueue\b")

PRIVILEGED_RE = re.compile(
    r"(founder|admin|impersonat|invite|role|revoke|session|password|permission|"
    r"entitle|plan|subscription|billing|grant|demote|promote|deactivat|suspend)",
    re.I,
)
CONNECTIVITY_RE = re.compile(
    r"(upload|storage|sendChatMessage|sendPortalMessage|replyToPortal|sendAdminReply|"
    r"paystack|flutterwave|initiatePayment|verifyPayment|refund|whatsapp|\bsms\b|"
    r"sendEmail|brevo|generateUrl|presign)",
    re.I,
)
PRIVILEGED_MODULES = {"sessions", "admin", "founder", "auth", "onboarding", "subscriptions", "plans"}


def load_registry():
    """The queue registry, read LIVE from the hook — never a second copy."""
    text = REGISTRY_FILE.read_text(encoding="utf-8", errors="replace")
    block = re.search(r"const MUTATION_NAMES\s*=\s*\[(.*?)\];", text, re.S)
    if not block:
        raise SystemExit("offline_audit: could not find MUTATION_NAMES in useOfflineQueue.ts")
    return set(re.findall(r"'([A-Za-z0-9_]+)'", block.group(1)))


def load_policy():
    if POLICY_FILE.exists():
        return json.loads(POLICY_FILE.read_text(encoding="utf-8"))
    return {"online_only": [], "module_rules": {}, "name_overrides": {}, "site_overrides": {}, "notes": {}}


def _override(value: str) -> tuple[str, str]:
    """'CLASS: reason' → (class, reason)."""
    cls, _, reason = str(value).partition(':')
    return cls.strip(), (reason or 'reviewed').strip()


def scan_tree(registry, policy):
    sites, queue_files, provider_files = [], set(), set()
    for path in sorted(SRC.rglob("*")):
        if path.suffix not in (".ts", ".tsx") or "node_modules" in path.parts:
            continue
        rel = path.relative_to(ROOT).as_posix()
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except Exception:
            continue
        if RE_OFFLINE_QUEUE_IMPORT.search(text):
            queue_files.add(rel)
        if RE_PROVIDER_WRITE.search(text):
            provider_files.add(rel)
        lines = text.split("\n")
        for lineno, line in enumerate(lines, 1):
            for regex, kind in ((RE_USEMUTATION, "mutation"), (RE_USEACTION, "action"),
                                (RE_CLIENT_MUTATION, "mutation"), (RE_CLIENT_ACTION, "action")):
                m = regex.search(line)
                if not m:
                    continue
                module, name = m.group(1), m.group(2)
                # a visible error handler within the next 6 lines (informational)
                window = "\n".join(lines[lineno - 1: lineno + 6])
                handled = bool(re.search(r"\.catch\(|\btry\b|onError|reportSaveFailure|addToast", window))
                sites.append({
                    "file": rel, "line": lineno, "module": module, "name": name, "kind": kind,
                    "registered": name in registry, "via_queue_file": rel in queue_files,
                    "via_provider": rel in provider_files, "handled": handled,
                })
    return sites


def classify(site, policy):
    full = f"{site['module']}.{site['name']}"
    site_key = f"{site['file']}:{site['line']}"
    if site["kind"] == "action":
        return "ACTION_READ", "Convex action (read/side-effect via action) — connectivity-dependent by nature; listed, not queued"
    if site["module"] in PRIVILEGED_MODULES or PRIVILEGED_RE.search(site["name"]):
        return "PRIVILEGED", "Founder/admin/identity/entitlement/session write — must remain online"
    if CONNECTIVITY_RE.search(site["name"]):
        return "CONNECTIVITY", "Upload / messaging / payment / email gateway — cannot be replayed offline"
    # A REGISTERED name reached through the offline write path is queued, whatever its module.
    if site["registered"] and (site["via_queue_file"] or site["via_provider"]):
        return "QUEUED", "Registered in the outbox and reached through the offline write path"
    # Reviewed decisions, most specific first: a single call site, a single name, then the module.
    for key in (site_key, f"~{site['file']}:{site['line']}"):
        if key in (policy.get("site_overrides") or {}):
            cls, reason = _override(policy["site_overrides"][key])
            return cls, f"site decision: {reason}"
    if full in (policy.get("name_overrides") or {}):
        cls, reason = _override(policy["name_overrides"][full])
        return cls, f"name decision: {reason}"
    if site["module"] in (policy.get("module_rules") or {}):
        rule = policy["module_rules"][site["module"]]
        if rule.get("class") == "CONDITIONAL":
            return "CONDITIONAL", f"module decision: {rule.get('reason', '')}"
        return rule.get("class", "ONLINE_ONLY"), f"module decision: {rule.get('reason', 'reviewed')}"
    if site["name"] in policy.get("online_only", []):
        return "ONLINE_ONLY", (policy.get("notes") or {}).get(site["name"], "Reviewed: online only")
    if site["registered"]:
        return "REGISTERED_DIRECT", "Registered, but this call site bypasses the queue — wire it or record an online-only decision"
    return "UNCLASSIFIED", "No decision recorded — needs a queue/online-only classification"


def build_report():
    registry = load_registry()
    policy = load_policy()
    sites = scan_tree(registry, policy)
    rows = []
    for s in sites:
        label, reason = classify(s, policy)
        rows.append({**s, "class": label, "reason": reason})
    counts = defaultdict(int)
    for r in rows:
        counts[r["class"]] += 1
    unhandled = [r for r in rows if r["kind"] == "mutation" and not r["handled"]]
    return {
        "registry_size": len(registry), "sites": len(rows), "files": len({r["file"] for r in rows}),
        "counts": dict(counts), "unhandled_mutation_sites": len(unhandled), "rows": rows,
    }


def render_markdown(rep):
    out = ["# Offline mutation coverage matrix (generated by scripts/offline_audit.py)", "",
           f"Queue registry (`src/hooks/useOfflineQueue.ts` `MUTATION_NAMES`): **{rep['registry_size']}** names. "
           f"Convex call sites in `src/`: **{rep['sites']}** across {rep['files']} files.", "",
           "## Coverage summary", ""]
    for label in ("QUEUED", "REGISTERED_DIRECT", "CONDITIONAL", "PRIVILEGED", "CONNECTIVITY", "ONLINE_ONLY", "UNCLASSIFIED", "ACTION_READ"):
        out.append(f"- **{label}**: {rep['counts'].get(label, 0)}")
    out.append(f"- mutation call sites with no visible error handling within 6 lines: {rep['unhandled_mutation_sites']} (informational)")
    for label, title in (("REGISTERED_DIRECT", "Registered but called directly (wire these or record an online-only decision)"),
                        ("CONDITIONAL", "Conditionally queueable core records — the Stage-3 wiring backlog (idempotency key / base updatedAt + conflict detection required)"),
                        ("UNCLASSIFIED", "No decision recorded (needs one)")):
        subset = [r for r in rep["rows"] if r["class"] == label]
        by_name = defaultdict(list)
        for r in subset:
            by_name[f"{r['module']}.{r['name']}"].append(f"{r['file']}:{r['line']}")
        out += ["", f"## {title} — {len(by_name)} names, {len(subset)} sites", ""]
        for name in sorted(by_name)[:60]:
            out.append(f"- `{name}` — {len(by_name[name])} site(s), e.g. {by_name[name][0]}")
        if len(by_name) > 60:
            out.append(f"- … and {len(by_name) - 60} more names")
    return "\n".join(out) + "\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--fail-unclassified", action="store_true")
    args = ap.parse_args()
    rep = build_report()
    if args.json:
        print(json.dumps(rep, indent=1))
    else:
        print(render_markdown(rep))
    if args.fail_unclassified and rep["counts"].get("UNCLASSIFIED", 0):
        print(f"::error::offline_audit: {rep['counts']['UNCLASSIFIED']} call sites are UNCLASSIFIED", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
