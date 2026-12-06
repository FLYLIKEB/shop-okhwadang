"""Refresh the audit queue from registered evidence and the current checkout."""
import argparse
from collections import Counter
from datetime import datetime, timezone
from functools import lru_cache
import json
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[3]
AUDIT = ROOT / "docs/qa/full-audit"


def paths(*args):
    result = subprocess.check_output(["git", *args], cwd=ROOT)
    return set(result.decode(errors="surrogateescape").split("\0")) - {""}


@lru_cache(None)
def changed(sha):
    if not re.fullmatch(r"[0-9a-fA-F]{40,64}", sha or ""):
        return None
    try:
        return paths("diff", "--no-renames", "--name-only", "-z", sha, "--") | paths(
            "ls-files", "--others", "--exclude-standard", "-z")
    except subprocess.CalledProcessError:
        return None


def classify(row, now):
    state = row["status"]
    if state == "NOT_APPLICABLE" and not row.get("exclusion_reason"):
        return "TODO", "제외 근거 누락"
    if state not in ("PASS", "FAIL", "NOT_APPLICABLE"):
        return state, row.get("recheck_reason") or state
    baseline = row["baseline"]
    files = changed(baseline.get("git_sha"))
    patterns = row["depends_on"] + row.get("source", [])
    if files is None or not patterns:
        reason = "변경 영향 확인 필요"
    else:
        # Brackets in Next.js routes are literal directory names.
        matchers = [re.compile(re.escape(p).replace(r"\*\*", ".*").replace(r"\*", "[^/]*"))
                    for p in patterns]
        hits = sorted(f for f in files if any(m.fullmatch(f) for m in matchers))
        reason = ", ".join(hits[:3])
    if not reason and row.get("review_due") and datetime.fromisoformat(row["review_due"]) <= now:
        reason = "증거 재검토 기한 경과"
    if not reason and state in ("PASS", "FAIL"):
        fixture = baseline.get("source_fixture_evidence") or baseline.get("evidence_baseline")
        fixture_path = AUDIT / fixture if fixture else None
        runtime = AUDIT / (baseline.get("runtime_identity") or "")
        kinds = {e["kind"] for e in row["evidence"] if e.get("path")
                 and (ROOT / e["path"]).is_file() and e.get("baseline") and
                 (e["baseline"] in (baseline.get("git_sha"), baseline.get("source_fingerprint"))
                  or ((ROOT / e["path"]) == fixture_path and runtime.is_file()))}
        if not kinds or (state == "PASS" and set(row["required_evidence"]) - kinds):
            reason = "해당 기준 버전의 실행 증거 확인 필요"
    if reason:
        return ("TODO" if state == "NOT_APPLICABLE" else "STALE"), reason
    return state, state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--read-only", action="store_true")
    args = parser.parse_args()
    registry = json.loads((AUDIT / "registry.json").read_text())
    if registry["schema_version"] != 1:
        raise ValueError("지원되지 않는 조사 목록 버전")
    counts, gaps = Counter(), Counter()
    queue = []
    mobile_gaps, payment_gaps = Counter(), Counter()
    now = datetime.now(timezone.utc)
    for row in registry["items"]:
        state, detail = classify(row, now)
        counts[state] += 1
        if state not in ("PASS", "FAIL", "NOT_APPLICABLE"):
            gaps[row["environment"]["name"]] += 1
            device = row["variant"].get("device")
            gateway = row["variant"].get("gateway")
            if device in ("iphone-safari", "android-chrome"):
                mobile_gaps[device] += 1
            if gateway and gateway != "mock":
                payment_gaps[gateway] += 1
        if state in ("TODO", "STALE", "RETEST"):
            queue.append(dict(id=row["id"], revision=row["revision"], variant_id=row["variant_id"],
                              environment=row["environment"]["name"], area=row["area"],
                              priority=row["priority"], reason=state, detail=detail))
    queue.sort(key=lambda r: (r["priority"], ["RETEST", "STALE", "TODO"].index(r["reason"]),
                              r["id"], r["variant_id"], r["environment"]))
    if not args.read_only:
        with tempfile.NamedTemporaryFile(mode="w", dir=AUDIT, delete=False) as tmp:
            json.dump(queue, tmp, ensure_ascii=False, indent=2)
            tmp.write("\n")
        Path(tmp.name).replace(AUDIT / "next-items.json")
    applicable = sum(counts.values()) - counts["NOT_APPLICABLE"]
    def rate(n):
        return round(100 * n / applicable, 2) if applicable else None
    print(json.dumps(dict(total=sum(counts.values()), applicable=applicable, states=counts,
                          investigated_pct=rate(counts["PASS"] + counts["FAIL"]),
                          passed_pct=rate(counts["PASS"]), unverified_by_environment=gaps,
                          mobile_gaps=mobile_gaps, payment_gateway_gaps=payment_gaps, queue_size=len(queue), next_five=queue[:5],
                          scope_status=registry.get("scope_status")), indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
