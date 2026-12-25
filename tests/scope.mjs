import assert from "node:assert/strict";
import test from "node:test";
import { chmodSync, copyFileSync, existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fixture, git, review, run, scopeScript, write } from "./helpers.mjs";

test("scope-only checks share the review rules for files and approved commits", (context) => {
  const repo = fixture(context);
  const args = ["--mode", "scope", "--scope", "scope.json"];
  write(repo, "scope.json", JSON.stringify({ allowed: ["src/"], restricted: ["db/migrations/"] }));
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Approve scope");
  const approved = git(repo, "rev-parse", "HEAD").trim();

  assert.equal(review(repo, args).hasAllowedScope, true);
  write(repo, "scope.json", JSON.stringify({ restricted: ["db/migrations/"] }));
  assert.equal(review(repo, args).hasAllowedScope, false);
  assert.equal(review(repo, [...args, "--scope-ref", approved]).scopeSource.commit, approved);
  assert.equal(review(repo, [...args, "--scope-ref", approved]).hasAllowedScope, true);

  for (const invalid of [{ allowed: ["../outside"] }, { unknown: [] }, { allowed: "src/" }]) {
    write(repo, "scope.json", JSON.stringify(invalid));
    assert.equal(run(repo, process.execPath, [scopeScript, ...args]).status, 2);
  }
  assert.equal(run(repo, process.execPath, [scopeScript, "--mode", "scope"]).status, 2);
  assert.equal(run(repo, process.execPath, [scopeScript, ...args, "--target", approved]).status, 2);
});

test("scope review reports staged, unstaged, untracked and both sides of renames", (context) => {
  const repo = fixture(context);
  write(repo, "src/report.mjs", "export const total = 1;\n");
  write(repo, "src-legacy/restricted.mjs", "export const legacy = 5;\n");
  write(repo, "src/old.mjs", "export const old = 1;\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "base");
  const base = git(repo, "rev-parse", "HEAD").trim();

  renameSync(join(repo, "src-legacy/restricted.mjs"), join(repo, "src/renamed.mjs"));
  rmSync(join(repo, "src/old.mjs"));
  git(repo, "add", "-A");
  write(repo, "src/report.mjs", "export const total = 2;\n");
  write(repo, "src-legacy/范围 外.mjs", "export const extra = 0;\n");
  write(repo, ".git/info/exclude", "scope.json\n");
  write(repo, "scope.json", JSON.stringify({
    allowed: ["src/"], restricted: ["src-legacy/restricted.mjs"], highRisk: ["src/report.mjs"],
  }));

  const before = git(repo, "status", "--porcelain=v1", "-z", "-uall");
  const staged = review(repo, ["--mode", "staged", "--scope", "scope.json"], 1);
  assert.equal(staged.base, base);
  const rename = staged.changes.find((change) => change.status === "R100");
  assert.deepEqual(rename, {
    status: "R100", oldPath: "src-legacy/restricted.mjs", path: "src/renamed.mjs",
    outside: ["src-legacy/restricted.mjs"], restricted: ["src-legacy/restricted.mjs"], highRisk: [],
  });
  assert.ok(staged.changes.some((change) => change.status === "D" && change.path === "src/old.mjs"));
  assert.ok(!staged.changes.some((change) => change.path === "src/report.mjs"));

  const unstaged = review(repo, ["--mode", "unstaged", "--scope", "scope.json"]);
  assert.equal(unstaged.comparedFrom, "index");
  assert.deepEqual(unstaged.changes.map((change) => change.highRisk), [["src/report.mjs"]]);
  const worktree = review(repo, ["--mode", "worktree", "--scope", "scope.json", "--include-untracked"], 1);
  assert.ok(worktree.changes.some((change) =>
    change.status === "?" && change.outside.includes("src-legacy/范围 外.mjs")));

  const unknown = review(repo, ["--mode", "staged"]);
  assert.equal(unknown.hasAllowedScope, false);
  assert.ok(unknown.changes.every((change) => change.outside === null));
  write(repo, "scope.json", '{"allowed":[]}');
  assert.ok(review(repo, ["--mode", "staged", "--scope", "scope.json"], 1).hasAllowedScope);
  const emptyScope = run(repo, process.execPath, [scopeScript, "--mode", "staged", "--scope="]);
  assert.equal(emptyScope.status, 2);
  assert.match(emptyScope.stderr, /non-empty JSON path/);
  write(repo, "scope.json", '{"allowed":["../escape"]}');
  assert.equal(run(repo, process.execPath, [scopeScript, "--mode", "staged", "--scope", "scope.json"]).status, 2);
  write(repo, "scope.json", '{"allow":["src/"]}');
  assert.equal(run(repo, process.execPath, [scopeScript, "--mode", "staged", "--scope", "scope.json"]).status, 2);
  assert.equal(git(repo, "status", "--porcelain=v1", "-z", "-uall"), before);
});

test("directory rules include the submodule root despite Git ignore settings", (context) => {
  const repo = fixture(context);
  write(repo, "README.md", "Fixture\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-qm", "Create first submodule revision");
  const first = git(repo, "rev-parse", "HEAD").trim();
  git(repo, "update-index", "--add", "--cacheinfo", `160000,${first},vendor`);
  git(repo, "commit", "-qm", "Track submodule");
  const base = git(repo, "rev-parse", "HEAD").trim();

  git(repo, "config", "diff.ignoreSubmodules", "all");
  git(repo, "update-index", "--cacheinfo", `160000,${base},vendor`);
  write(repo, "scope.json", '{"allowed":["vendor/"],"restricted":["vendor/"],"highRisk":["vendor/"]}');
  const result = review(repo, ["--mode", "staged", "--scope", "scope.json"], 1);
  assert.deepEqual(result.changes, [{
    status: "M", path: "vendor", outside: [], restricted: ["vendor"], highRisk: ["vendor"],
  }]);
});

test("review loads the scope from the approved commit even if the candidate widens it", (context) => {
  const repo = fixture(context);
  write(repo, "plans/approved scope.json", '{"allowed":["src/"]}');
  write(repo, "vendor/service.mjs", "export const enabled = false;\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Approved scope");
  const approved = git(repo, "rev-parse", "HEAD").trim();
  write(repo, "plans/approved scope.json", '{"allowed":["src/","vendor/","plans/"]}');
  write(repo, "vendor/service.mjs", "export const enabled = true;\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Candidate modifies implementation and scope");
  const args = ["--mode", "commits", "--base", approved, "--target", "HEAD",
    "--scope", "plans/approved scope.json"];
  const result = review(repo, [...args, "--scope-ref", approved], 1);
  assert.deepEqual(result.scopeSource, {
    kind: "commit", commit: approved, path: "plans/approved scope.json",
  });
  assert.deepEqual(result.changes.map((change) => change.outside), [
    ["plans/approved scope.json"], ["vendor/service.mjs"],
  ]);
  const movingRef = run(repo, process.execPath, [scopeScript, ...args, "--scope-ref", "HEAD"]);
  assert.equal(movingRef.status, 2);
  assert.match(movingRef.stderr, /full commit SHA/);
});

test("working tree review reports paths hidden by index flags as incomplete", (context) => {
  const repo = fixture(context);
  write(repo, "assumed.txt", "original\n");
  write(repo, "skipped.txt", "original\n");
  write(repo, "visible.txt", "original\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Base");
  git(repo, "update-index", "--assume-unchanged", "assumed.txt");
  git(repo, "update-index", "--skip-worktree", "skipped.txt");
  write(repo, "assumed.txt", "modified\n");
  write(repo, "skipped.txt", "modified\n");
  write(repo, "visible.txt", "modified\n");
  const staged = review(repo, ["--mode", "staged"]);
  assert.deepEqual(staged.unchecked, []);
  for (const mode of ["worktree", "unstaged"]) {
    const result = review(repo, ["--mode", mode], 2);
    assert.deepEqual(result.unchecked, ["assumed.txt", "skipped.txt"]);
    assert.deepEqual(result.changes.map((change) => change.path), ["visible.txt"]);
  }
});

test("scope review avoids configured filesystem monitors and worktree filters", (context) => {
  const repo = fixture(context);
  write(repo, ".gitattributes", "*.txt filter=scope-probe\n");
  write(repo, "filtered.txt", "original\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Base");

  write(repo, ".git/probe-monitor", "#!/bin/sh\nprintf invoked >.git/monitor-marker\nexit 1\n");
  chmodSync(join(repo, ".git/probe-monitor"), 0o755);
  git(repo, "config", "core.fsmonitor", ".git/probe-monitor");
  git(repo, "status", "--porcelain");
  assert.ok(existsSync(join(repo, ".git/monitor-marker")));
  rmSync(join(repo, ".git/monitor-marker"));
  write(repo, "filtered.txt", "modified\n");
  const result = review(repo, ["--mode", "worktree"]);
  assert.deepEqual(result.changes.map((change) => change.path), ["filtered.txt"]);
  assert.equal(existsSync(join(repo, ".git/monitor-marker")), false);

  const filter = 'printf invoked >.git/filter-marker; cat';
  for (const kind of ["clean", "process"]) {
    git(repo, "config", `filter.scope-probe.${kind}`, filter);
    const blocked = review(repo, ["--mode", "worktree", "--include-untracked"], 2);
    assert.deepEqual(blocked.filteredPaths, ["filtered.txt"]);
    assert.deepEqual(blocked.changes, []);
    assert.equal(blocked.includesUntracked, false);
    assert.deepEqual(review(repo, ["--mode", "staged"]).filteredPaths, []);
    assert.equal(existsSync(join(repo, ".git/filter-marker")), false);
    git(repo, "config", "--unset", `filter.scope-probe.${kind}`);
  }
  assert.equal(existsSync(join(repo, ".git/monitor-marker")), false);
});

test("an explicit repository ignores caller Git paths, a hook can still review its active index", (context) => {
  const caller = fixture(context);
  const target = fixture(context);
  for (const repo of [caller, target]) git(repo, "commit", "--allow-empty", "-qm", "Base");
  write(caller, "allowed", "caller\n");
  git(caller, "add", "allowed");
  write(caller, "scope.json", '{"restricted":["vendor/"]}');
  write(target, "vendor/item", "target\n");
  git(target, "add", "vendor/item");

  const args = [scopeScript, "--mode", "staged", "--repo", target, "--scope", "scope.json"];
  const gitDir = join(caller, ".git");
  const index = join(gitDir, "index");
  for (const env of [
    { GIT_DIR: gitDir, GIT_WORK_TREE: caller, GIT_COMMON_DIR: gitDir },
    { GIT_INDEX_FILE: index },
  ]) {
    const result = run(caller, process.execPath, args, { env });
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.deepEqual(JSON.parse(result.stdout).changes.map((item) => item.restricted), [["vendor/item"]]);
  }

  const hookIndex = join(gitDir, "hook-index");
  copyFileSync(index, hookIndex);
  git(caller, "restore", "--staged", "allowed");
  const hook = run(caller, process.execPath, [scopeScript, "--mode", "staged"], {
    env: { GIT_INDEX_FILE: hookIndex },
  });
  assert.equal(hook.status, 0, hook.stderr);
  assert.deepEqual(JSON.parse(hook.stdout).changes.map((item) => item.path), ["allowed"]);
});

test("a warning during untracked enumeration marks an otherwise successful scan incomplete", (context) => {
  const repo = fixture(context);
  git(repo, "commit", "--allow-empty", "-qm", "Base");
  write(repo, "visible", "untracked\n");
  // Permission bits are ineffective for root and do not model Windows ACLs.
  const warn = `
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const spawn = childProcess.spawnSync;
    childProcess.spawnSync = (file, args, options) => {
      const result = spawn(file, args, options);
      if (file === "git" && args.includes("ls-files") && args.includes("--others")) {
        result.stderr = "warning: could not open directory 'vendor/': Permission denied";
      }
      return result;
    };
    syncBuiltinESMExports();
  `;
  const args = ["--mode", "worktree", "--include-untracked"];
  const result = run(repo, process.execPath, [
    "--import", "data:text/javascript," + encodeURIComponent(warn), scopeScript, ...args,
  ]);
  assert.equal(result.status, 2, result.stderr || result.stdout);
  assert.match(result.stderr, /Permission denied/);
  const scan = JSON.parse(result.stdout);
  assert.equal(scan.includesUntracked, false);
  assert.deepEqual(scan.changes.map(({ path }) => path), ["visible"]);
  assert.equal(review(repo, args).includesUntracked, true);
});

test("merge-base requires a unique common ancestor and allows explicit snapshots", (context) => {
  const repo = fixture(context);
  git(repo, "commit", "--allow-empty", "-qm", "Base");
  const tree = git(repo, "rev-parse", "HEAD^{tree}").trim();
  const commit = (label, ...parents) =>
    git(repo, "commit-tree", tree, "-m", label, ...parents.flatMap((id) => ["-p", id])).trim();
  const first = commit("First", "HEAD");
  const second = commit("Second", "HEAD");
  const left = commit("Left", first, second);
  const right = commit("Right", second, first);
  const args = ["--mode", "commits", "--base", left, "--target", right];
  const result = run(repo, process.execPath, [scopeScript, ...args, "--merge-base"]);
  assert.equal(result.status, 2, result.stderr || result.stdout);
  assert.match(result.stderr, /multiple merge bases/i);
  assert.equal(review(repo, args).comparedFrom, left);
  const unrelated = run(repo, process.execPath, [
    scopeScript, "--mode", "commits", "--base", left, "--target", commit("Other root"), "--merge-base",
  ]);
  assert.equal(unrelated.status, 2, unrelated.stderr || unrelated.stdout);
  assert.match(unrelated.stderr, /no common ancestor/i);
});

test("before the first commit only an implicit baseline uses the empty tree", (context) => {
  const repo = fixture(context);
  write(repo, "vendor/item", "first\n");
  write(repo, "scope.json", '{"restricted":["vendor/"]}');
  git(repo, "add", "vendor/item");
  const empty = git(repo, "hash-object", "-t", "tree", "--stdin").trim();
  for (const mode of ["staged", "worktree"]) {
    const args = ["--mode", mode, "--scope", "scope.json"];
    const result = review(repo, args, 1);
    assert.equal(result.comparedFrom, empty);
    assert.deepEqual(result.changes.map(({ status, restricted }) => [status, restricted]), [["A", ["vendor/item"]]]);
    assert.equal(run(repo, process.execPath, [scopeScript, ...args, "--base", "HEAD"]).status, 2);
  }
});

test("scope JSON from files and commits accepts a BOM and rejects invalid UTF-8", (context) => {
  const repo = fixture(context);
  write(repo, "valid.json", '\uFEFF{"allowed":["src/"]}');
  write(repo, "invalid.json", Buffer.concat([Buffer.from('{"allowed":["'), Buffer.from([0xff]), Buffer.from('"]}')]));
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Scope inputs");
  const approved = git(repo, "rev-parse", "HEAD").trim();
  for (const source of [[], ["--scope-ref", approved]]) {
    const args = ["--mode", "scope", ...source, "--scope"];
    assert.equal(review(repo, [...args, "valid.json"]).hasAllowedScope, true);
    const invalid = run(repo, process.execPath, [scopeScript, ...args, "invalid.json"]);
    assert.equal(invalid.status, 2, invalid.stdout);
    assert.match(invalid.stderr, /utf-8/i);
  }
});
