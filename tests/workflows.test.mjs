import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, git, review, run, write } from "./helpers.mjs";
import "./scope.mjs";
import "./milestone.mjs";
import "./marketplace.mjs";
import "./discovery.mjs";
import "./guidance.mjs";
import "./routing/checks.mjs";
import "./routing/scenarios.test.mjs";
import "./routing/evidence.test.mjs";
import "./routing/live.test.mjs";
import "./routing/verify-ui.test.mjs";
import "./routing/collect.test.mjs";
import "./routing/preview.test.mjs";
import "./routing/browser.test.mjs";
import "./release.mjs";

test("fixture Git reads an empty regular config instead of a device or caller settings", (context) => {
  const outer = fixture(context);
  const config = "[fixture]\n\tfromCaller = true\n";
  write(outer, ".gitconfig", config);
  write(outer, "git/config", config);
  write(outer, "caller.config", config);
  const probe = `
    import assert from "node:assert/strict";
    import { statSync } from "node:fs";
    import { isAbsolute } from "node:path";
    import { git, run } from "${new URL("./helpers.mjs", import.meta.url)}";
    const file = run(".", process.execPath, ["-p", "process.env.GIT_CONFIG_GLOBAL"]).stdout.trim();
    assert.ok(isAbsolute(file) && statSync(file).isFile(), "Git needs a regular config file");
    assert.equal(git(".", "config", "--global", "--list"), "");
    assert.equal(run(".", "git", ["config", "--get", "fixture.fromCaller"]).status, 1);
  `;
  const result = run(outer, process.execPath, ["--input-type=module", "--eval", probe], {
    env: {
      HOME: outer, USERPROFILE: outer, XDG_CONFIG_HOME: outer,
      GIT_CONFIG_GLOBAL: join(outer, "caller.config"), GIT_CONFIG_SYSTEM: join(outer, "caller.config"),
    },
  });
  assert.equal(result.status, 0, result.stderr);
});

test("fixture commands leave the invoking Git hook's repository and index intact", (context) => {
  const outer = fixture(context);
  git(outer, "config", "user.name", "Outer repository");
  git(outer, "commit", "--allow-empty", "-qm", "Original commit");
  write(outer, "keep.txt", "pending change\n");
  git(outer, "add", "keep.txt");
  const snapshot = () => ({
    head: git(outer, "rev-parse", "HEAD"),
    config: readFileSync(join(outer, ".git/config")),
    index: readFileSync(join(outer, ".git/index")),
  });
  const before = snapshot();
  // Load the helpers in a fresh process, just as a linked worktree's hook would.
  const probe = `
    import test from "node:test";
    import { fixture, git, write } from "${new URL("./helpers.mjs", import.meta.url)}";
    test("make an isolated commit", (context) => {
      const repo = fixture(context);
      write(repo, "file", "fixture");
      git(repo, "add", "file");
      git(repo, "commit", "-qm", "Fixture commit");
    });
  `;
  const env = {
    NODE_TEST_CONTEXT: undefined,
    GIT_DIR: join(outer, ".git"),
    GIT_INDEX_FILE: join(outer, ".git/index"),
  };
  const result = run(outer, process.execPath, ["--input-type=module", "--eval", probe], { env });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(snapshot(), before);
});

test("confirmed milestone supports handoff, root-cause regression and independent merge review", (context) => {
  const repo = fixture(context);
  write(repo, "src/sum.mjs", "export const sum = (rows) => rows.reduce((total, row) => total + row.amount, 0);\n");
  write(repo, "src/report.mjs", [
    'import { sum } from "./sum.mjs";',
    "export function report(rows) {",
    "  const billable = rows.filter((row) => row.amount);",
    "  return { total: sum(billable), count: billable.length };",
    "}",
    "",
  ].join("\n"));
  write(repo, "tests/report.test.mjs", [
    'import assert from "node:assert/strict";',
    'import { report } from "../src/report.mjs";',
    'assert.deepEqual(report([{ amount: 2 }]), { total: 2, count: 1 });',
    "",
  ].join("\n"));
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Synthetic report has zero-count bug");
  const base = git(repo, "rev-parse", "HEAD").trim();

  // Confirmed handoff uses these same fields for implementation and review.
  const handoff = {
    base,
    scope: { allowed: ["src/report.mjs", "tests/report.test.mjs"], restricted: ["src/sum.mjs"] },
    acceptance: "AC-1: zero amounts count as rows, and the total is unchanged",
    workdir: "tests",
    quickCheck: ["report.test.mjs"],
    mergeCheck: ["--test", "report.test.mjs"],
  };
  assert.equal(git(repo, "rev-parse", "HEAD").trim(), handoff.base);
  write(repo, "scope.json", JSON.stringify(handoff.scope));
  const testSource = readFileSync(join(repo, "tests/report.test.mjs"), "utf8");
  write(repo, "tests/report.test.mjs", testSource +
    'assert.deepEqual(report([{ amount: 0 }, { amount: 2 }]), { total: 2, count: 2 }, "AC-1");\n');
  const checkDirectory = join(repo, handoff.workdir);
  const before = run(checkDirectory, process.execPath, handoff.quickCheck);
  assert.equal(before.status, 1);
  assert.match(before.stderr, /AC-1/);

  const source = readFileSync(join(repo, "src/report.mjs"), "utf8");
  assert.match(source, /count: billable.length/);
  write(repo, "src/report.mjs", source.replace("count: billable.length", "count: rows.length"));
  const after = run(checkDirectory, process.execPath, handoff.quickCheck);
  assert.equal(after.status, 0, after.stderr);
  write(repo, "src/sum.mjs", readFileSync(join(repo, "src/sum.mjs"), "utf8") + "// Unrelated change\n");
  const drift = review(repo, ["--mode", "worktree", "--base", base, "--scope", "scope.json"], 1);
  const restricted = drift.changes.find((change) => change.path === "src/sum.mjs");
  assert.deepEqual(restricted.outside, ["src/sum.mjs"]);
  assert.deepEqual(restricted.restricted, ["src/sum.mjs"]);
  git(repo, "restore", "--", "src/sum.mjs");
  git(repo, "add", "--", ...handoff.scope.allowed);
  git(repo, "commit", "-qm", "Include zero amounts in report row count");
  const target = git(repo, "rev-parse", "HEAD").trim();
  const result = review(repo, ["--mode", "commits", "--base", base, "--target", target, "--merge-base", "--scope", "scope.json"]);
  assert.equal(result.comparedFrom, base);
  assert.equal(result.target, target);
  assert.deepEqual(result.changes.map((change) => change.path).sort(), handoff.scope.allowed);
  assert.equal(result.changes.filter((change) => change.outside.length || change.restricted.length).length, 0);
  const merge = run(checkDirectory, process.execPath, handoff.mergeCheck);
  assert.equal(merge.status, 0, merge.stderr || merge.stdout);

  git(repo, "switch", "--detach", base);
  write(repo, "upstream-only.txt", "Changes on the base branch after the feature forked.\n");
  git(repo, "add", "upstream-only.txt");
  git(repo, "commit", "-qm", "Advance base branch");
  const newerBase = git(repo, "rev-parse", "HEAD").trim();
  const compare = ["--mode", "commits", "--base", newerBase, "--target", target, "--scope", "scope.json"];
  assert.equal(review(repo, [...compare, "--merge-base"]).comparedFrom, base);
  const snapshot = review(repo, compare, 1);
  assert.ok(snapshot.changes.some((change) =>
    change.status === "D" && change.outside.includes("upstream-only.txt")));
});
