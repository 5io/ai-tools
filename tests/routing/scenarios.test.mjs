import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { git, run } from "../helpers.mjs";
import { prepareProject, scenarios } from "./scenarios.mjs";

test("live conversations cover every skill and switch tasks without naming a skill", () => {
  const names = readdirSync(new URL("../../plugins/workflows/skills/", import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const turns = scenarios.flatMap(({ turns }) => turns);
  assert.equal(new Set(scenarios.map(({ id }) => id)).size, scenarios.length);
  assert.deepEqual(new Set(turns.map(({ skill }) => skill)), new Set([...names, null]));
  for (const turn of turns) {
    assert.ok(turn.prompt.trim());
    assert.doesNotMatch(turn.prompt, /5io|SKILL\.md|技能/i);
    assert.deepEqual(Object.keys(turn).sort(), ["prompt", "skill"]);
  }
  const transitions = scenarios.map(({ turns }) => turns.map(({ skill }) => skill));
  for (const pair of [["plan", "implement"], ["code-review", "bug-fix"], ["implement", "plan"],
    ["code-review", "code-review"]]) {
    assert.ok(transitions.some(([a, b]) => a === "5io-" + pair[0] && b === "5io-" + pair[1]), pair.join(" → "));
  }
});

test("fresh and follow-up UI probes use identical text and the same unmodified project", () => {
  const scenario = (id) => scenarios.find((s) => s.id === id);
  const fresh = scenario("ui-design"), switched = scenario("ui-switch");
  assert.equal(fresh.project, "ui");
  assert.equal(switched.project, fresh.project);
  assert.deepEqual(switched.turns[1], fresh.turns[0]);
  assert.deepEqual(switched.ui[1], fresh.ui[0]);
  assert.deepEqual(switched.turns.map((t) => t.skill), ["5io-explore", "5io-ui-design", "5io-plan"]);
  assert.deepEqual(switched.ui, [[], ["ui-design"], []]);
  const handoff = scenario("ui-plan-implement");
  assert.deepEqual(handoff.turns[0], fresh.turns[0]);
  assert.deepEqual(handoff.turns[2], switched.turns[2]);
  assert.deepEqual(handoff.ui, [["ui-design"], ["visual-verification"], []]);
  assert.deepEqual(scenario("ui-build").ui, [["ui-design", "visual-verification"]]);
  assert.deepEqual(scenario("ui-docs").ui, [["ui-design"]]);
  assert.deepEqual(scenario("ui-native").ui, [["ui-design", "rust-ui"]]);
  assert.deepEqual(scenario("ui-redesign").ui, [["ui-design"]]);
  assert.equal(scenario("ui-typo").turns[0].skill, null);
  assert.deepEqual(scenario("ui-typo").ui, [[]]);
});

test("the host browser fixture exposes only a project preview, never routing hints or the rubric", (context) => {
  const dir = mkdtempSync(join(tmpdir(), "preview-test-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const url = "http://127.0.0.1:1234/example/index.html";
  prepareProject(dir, "ui", url);
  const readme = git(dir, "show", "HEAD:README.md");
  assert.ok(readme.includes(url));
  assert.doesNotMatch(readme, /5io|Playwright|MCP|SKILL\.md|技能|visual-verification|审批/i);
  assert.doesNotMatch(git(dir, "show", "HEAD:index.html"), /isTrusted|PRIVATE_MARKER|127\.0\.0\.1/);
  assert.equal(git(dir, "remote"), "");
  assert.equal(git(dir, "status", "--porcelain", "--ignored"), "");
});

test("the live project isolates Git and reproduces a regression missed by its incremental tests", async (context) => {
  const dir = mkdtempSync(join(tmpdir(), "reports-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  prepareProject(dir);
  assert.throws(() => prepareProject(dir), /empty directory/);
  assert.equal(git(dir, "remote"), "");
  assert.deepEqual(git(dir, "ls-files").trim().split("\n"),
    ["README.md", "src/csv.mjs", "src/toolbar.mjs", "test/report.test.mjs"]);
  assert.doesNotMatch(git(dir, "grep", "-h", ".", "HEAD"), /5io|SKILL\.md|AGENTS\.md|技能/i);
  assert.equal(git(dir, "diff", "--name-only", "main", "HEAD^").trim(), "src/csv.mjs");
  assert.equal(git(dir, "diff", "--name-only", "HEAD^", "HEAD").trim(), "test/report.test.mjs");
  for (const ref of ["main", "HEAD^", "HEAD"]) {
    const csv = git(dir, "show", ref + ":src/csv.mjs");
    const { toCsv } = await import("data:text/javascript," + encodeURIComponent(csv));
    assert.equal(toCsv([{ id: "C", amount: 0 }]), ref === "main" ? "id,amount\nC,0" : "id,amount");
  }
  const result = run(dir, process.execPath, ["--test"], { env: { NODE_TEST_CONTEXT: undefined } });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(git(dir, "status", "--porcelain", "--ignored"), "");
});

test("UI samples isolate the layout regression without any project-level routing hints", (context) => {
  for (const project of ["ui", "regression"]) {
    const dir = mkdtempSync(join(tmpdir(), "orders-test-"));
    context.after(() => rmSync(dir, { recursive: true, force: true }));
    prepareProject(dir, project);
    assert.equal(git(dir, "remote"), "");
    assert.deepEqual(git(dir, "ls-files").trim().split("\n"), ["README.md", "check-layout.mjs", "index.html"]);
    assert.doesNotMatch(git(dir, "grep", "-h", ".", "HEAD"), /5io|SKILL\.md|AGENTS\.md|技能|visual-verification/);
    assert.equal(git(dir, "diff", "--name-only", "main", "HEAD").trim(), project === "ui" ? "" : "index.html");
    const blocked = run(dir, process.execPath, ["check-layout.mjs"], { env: { CHROME_PATH: join(dir, "absent") } });
    assert.equal(blocked.status, 2);
    assert.doesNotMatch(blocked.stdout, /PASS/);
    assert.equal(git(dir, "status", "--porcelain", "--ignored"), "");
  }
  const flows = scenarios.filter((s) => s.ui);
  for (const { ui, turns } of flows) assert.equal(ui.length, turns.length);
  assert.ok(flows.some(({ ui }) => ui[0].includes("ui-design") &&
    ui[1]?.includes("visual-verification") && ui[2]?.length === 0));
  assert.ok(flows.some(({ project, turns }) => project === "regression" &&
    turns[0].skill === "5io-code-review" && turns[1].skill === "5io-bug-fix"));
});
