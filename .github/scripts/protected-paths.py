#!/usr/bin/env python3
"""The merge gate's safety check for protected files, in place of the owner's review of every one (the owner, 2026-12-07:
"Safety check, then auto-merge"). It reads a pull request's change as data (git show of base and head, nothing of the
pull request run) and passes it only when every protected file changed in a known-safe way; anything else needs the
owner, and their label owner-approved lets it through on purpose.
  protected-paths.py --repo DIR --base SHA --head SHA [--public]     exit 0 safe, 1 needs the owner (each reason said)
Known-safe in .github/workflows (YAML compared job by job, step by step):
  runs-on (not a self-hosted label in a public repository), timeout-minutes, concurrency, names, matrix values,
  continue-on-error, an action's version when it stays the same action from an allowlisted org and is pinned by commit.
Needs the owner: a new job or step, a step's run or with changed, env or permissions changed, a new secrets reference,
  a trigger that runs with secrets on others' code (pull_request_target, workflow_run), any change to a job that
  publishes or tags, a new workflow file, CODEOWNERS, this check's own files, .github/actions/*, release.sh.
Known-safe in release.json: added checks, notes, versions, after_minutes. Needs the owner: a check removed or changed,
  and release, after_release, again, tag, remote or branch changed."""
import json, re, subprocess, sys

ORGS = {"actions", "github", "shivammathur", "softprops", "pypa", "docker", "dorny"}
OWN = {".github/CODEOWNERS", "CODEOWNERS", ".github/workflows/protected-paths.yml", ".github/scripts/protected-paths.py"}
SAFE_JOB_KEYS = {"runs-on", "timeout-minutes", "concurrency", "name", "strategy", "continue-on-error"}
PUBLISH = re.compile(r"npm (stage )?publish|twine upload|pypi-publish|gh release|git tag|git push .*tag|action-gh-release|vsce publish|cargo publish", re.I)


def git(repo, *a):
    p = subprocess.run(["git", "-C", repo, *a], capture_output=True, text=True); return p.returncode, p.stdout


def show(repo, ref, path):
    rc, out = git(repo, "show", f"{ref}:{path}"); return out if rc == 0 else None


def uses_ok(old, new):
    """The same action, from an allowlisted org, pinned by a full commit."""
    o, n = str(old).split("@", 1), str(new).split("@", 1)
    return len(o) == 2 and len(n) == 2 and o[0] == n[0] and o[0].split("/")[0] in ORGS and re.fullmatch(r"[0-9a-f]{40}", n[1]) is not None


def self_hosted(runs_on):
    s = json.dumps(runs_on) if not isinstance(runs_on, str) else runs_on
    return "self-hosted" in s and "github.repository" not in s   # a repository-picked runner (MCP Tools' fromJSON) is judged by its expression


def steps_diff(job, a, b, why):
    sa, sb = a.get("steps") or [], b.get("steps") or []
    if len(sa) != len(sb): why.append(f"job {job}: steps added or removed ({len(sa)} → {len(sb)})"); return
    for k, (x, y) in enumerate(zip(sa, sb), 1):
        for key in set(x) | set(y):
            if x.get(key) == y.get(key) or key == "name": continue
            if key == "uses" and uses_ok(x.get("uses"), y.get("uses")): continue
            if key == "timeout-minutes" or key == "continue-on-error": continue
            why.append(f"job {job}, step {k}: {key} changed")


def workflow(path, old, new, public, why):
    try: import yaml
    except ImportError:   # GitHub's Ubuntu images carry no PyYAML (26.04 and 24.04, read 2026-12-09): not read is not passed
        why.append(f"{path}: this runner has no PyYAML, so the change was not read: it needs the owner"); return
    try: a, b = yaml.safe_load(old) or {}, yaml.safe_load(new) or {}
    except yaml.YAMLError as e: why.append(f"{path}: does not read as YAML ({e})"); return
    ta, tb = a.get("on", a.get(True)), b.get("on", b.get(True))   # YAML reads a bare on: as True
    if ta != tb:
        if any(t in json.dumps(tb) for t in ("pull_request_target", "workflow_run")): why.append(f"{path}: a trigger that runs with secrets on others' code")
        else: why.append(f"{path}: its triggers changed")
    for key in ("permissions", "env", "defaults"):
        if a.get(key) != b.get(key): why.append(f"{path}: {key} changed")
    ja, jb = a.get("jobs") or {}, b.get("jobs") or {}
    for job in sorted(set(ja) | set(jb)):
        x, y = ja.get(job), jb.get(job)
        if x is None: why.append(f"{path}: a new job, {job}"); continue
        if y is None: why.append(f"{path}: job {job} removed"); continue
        if PUBLISH.search(json.dumps(x)) or PUBLISH.search(json.dumps(y)):
            if x != y: why.append(f"{path}: job {job} publishes or tags, and it changed")
            continue
        for key in set(x) | set(y):
            if x.get(key) == y.get(key) or key == "steps": continue
            if key not in SAFE_JOB_KEYS: why.append(f"{path}: job {job}: {key} changed"); continue
            if key == "runs-on" and public and self_hosted(y.get(key)): why.append(f"{path}: job {job}: a self-hosted runner in a public repository (a stranger's pull request would run on our machine)")
        steps_diff(f"{path}:{job}", x, y, why)
    if "secrets." in new and new.count("secrets.") > (old or "").count("secrets."): why.append(f"{path}: a new secrets reference")


def release_json(old, new, why):
    try: a, b = json.loads(old), json.loads(new)
    except ValueError as e: why.append(f"release.json: does not read as JSON ({e})"); return
    for key in ("release", "after_release", "again", "tag", "remote", "branch", "moving_tag", "github_release"):
        if a.get(key) != b.get(key): why.append(f"release.json: {key} changed")
    for key in ("preflight", "after"):
        nb = {json.dumps(c, sort_keys=True) for c in b.get(key) or []}
        gone = [c.get("what", "?") for c in a.get(key) or [] if json.dumps(c, sort_keys=True) not in nb]
        if gone: why.append(f"release.json: {key} check removed or changed: {', '.join(gone)[:200]}")


def check(repo, base, head, public):
    rc, out = git(repo, "diff", "--name-status", "--no-renames", f"{base}...{head}")
    if rc: return [f"git could not compare {base[:10]} and {head[:10]}"]
    why = []
    for line in out.splitlines():
        st, path = line.split("\t", 1)
        protected = path.startswith(".github/") or path in ("release.json", "release.sh", "CODEOWNERS") or path.endswith("/release.json")
        if not protected: continue
        if path in OWN: why.append(f"{path}: the gate's own file"); continue
        if path.startswith(".github/actions/") or path.endswith("release.sh"): why.append(f"{path}: code the release or CI runs"); continue
        old, new = show(repo, base, path), show(repo, head, path)
        if path.startswith(".github/workflows/") and path.endswith((".yml", ".yaml")):
            if old is None: why.append(f"{path}: a new workflow"); continue
            if new is None: why.append(f"{path}: a workflow removed"); continue
            workflow(path, old, new, public, why)
        elif path.endswith("release.json"):
            if old is None or new is None: why.append(f"{path}: added or removed"); continue
            release_json(old, new, why)
        elif path.startswith(".github/") and path.endswith((".md", "dependabot.yml", ".github/FUNDING.yml")) or "/ISSUE_TEMPLATE/" in path: continue
        else: why.append(f"{path}: a protected file of a kind this check does not read")
    return why


def main(v):
    o = dict(zip(v[::2], v[1::2])) if len(v) % 2 == 0 else {}
    if "--public" in v: v = [x for x in v if x != "--public"]; o = dict(zip(v[::2], v[1::2])); public = True
    else: public = False
    if not all(k in o for k in ("--repo", "--base", "--head")): print(__doc__); return 64
    why = check(o["--repo"], o["--base"], o["--head"], public)
    if not why: print("protected-paths: every protected file changed in a known-safe way, or none changed"); return 0
    print("protected-paths: this needs the owner (their label owner-approved lets it through):"); [print("  - " + w) for w in why]; return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
