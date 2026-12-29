import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fixture, run } from "../helpers.mjs";
import { codexSkills } from "./hosts.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const plugin = join(root, "plugins/workflows");
const cases = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const evaluate = (args, input) => run(root, process.execPath, ["tests/routing/eval.mjs", ...args], { input });
function output(args) {
  const result = evaluate(args);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("host checker rejects an incomplete upgrade instead of silently skipping verification", () => {
  const result = run(root, process.execPath, ["tests/routing/hosts.mjs", "--upgrade"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage: node tests\/routing\/hosts\.mjs/);
});

test("Codex discovery skips developer metadata but preserves duplicates and checks descriptions", () => {
  const item = { type: "input_text", text: "- 5io:5io-ui-design (file: example)" };
  const discover = (...content) => codexSkills(JSON.stringify([
    { role: "developer" },
    { role: "user", content: [item] },
    { role: "developer", content: [{ ...item, type: "output_text" }, ...content] },
  ]), join(plugin, "skills"));
  assert.deepEqual(discover(), []);
  assert.deepEqual(discover(item), ["5io-ui-design"]);
  assert.deepEqual(discover(item, item), ["5io-ui-design", "5io-ui-design"]);
  assert.throws(() => discover({ ...item, text: "- 5io:5io-ui-design: stale" }), /Unexpected Codex description/);
});

test("all nine workflows and the independent UI skill allow automatic use without a project template or hook", () => {
  const catalog = output(["catalog", "metadata"]);
  const names = catalog.map(({ name }) => name).sort();
  assert.equal(new Set(catalog.map(({ description }) => description)).size, names.length);
  assert.deepEqual(names, ["bug-fix", "code-review", "delegate", "explore", "govern", "implement",
    "plan", "refactor", "research", "ui-design"].map((name) => "5io-" + name));
  assert.deepEqual(output(["catalog", "names"]).sort(), names);
  for (const { name, description } of catalog) {
    assert.match(description, /\p{Script=Han}/u, name);
    assert.match(description, /[A-Za-z]{3,} [A-Za-z]{2,}/, name);
    const directory = join(plugin, "skills", name);
    const entry = readFileSync(join(directory, "SKILL.md"), "utf8");
    assert.ok(entry.startsWith("---"), name);
    assert.doesNotMatch(entry.split(/^---\r?$/m)[1], /disable-model-invocation:\s*true/);
    assert.match(readFileSync(join(directory, "agents/openai.yaml"), "utf8"),
      /^policy:\r?\n  allow_implicit_invocation: true\r?$/m, name);
  }
  for (const host of ["", ".claude-plugin", ".codebuddy-plugin"]) {
    const manifest = JSON.parse(readFileSync(join(plugin, host, "plugin.json")));
    assert.equal(manifest.hooks, undefined);
    assert.equal(manifest.extensions?.["com.openai"]?.hooks, undefined);
  }
  assert.ok(!existsSync(join(plugin, "hooks/hooks.json")));
  assert.ok(!existsSync(join(plugin, "hooks.json")));
});

test("each packaged skill keeps its own resources when installed without companions", (context) => {
  const checker = join(plugin, "skills/5io-govern/scripts/check-guidance.mjs");
  for (const name of output(["catalog", "names"])) {
    const repo = fixture(context);
    cpSync(join(plugin, "skills", name), join(repo, ".agents/skills", name), { recursive: true });
    const result = run(repo, process.execPath, [checker]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout);
    assert.equal(report.skills, 1);
    for (const warning of report.warnings) assert.match(warning, /unavailable companion skill/);
  }
});

test("only the independent UI skill owns and loads design and verification resources", () => {
  const guides = join(plugin, "skills/5io-ui-design/references");
  for (const name of output(["catalog", "names"])) {
    const dir = join(plugin, "skills", name);
    const entry = readFileSync(join(dir, "SKILL.md"), "utf8");
    if (name !== "5io-ui-design") {
      assert.doesNotMatch(entry, /5io-ui-design|ui-design\.md|design-systems\.md|visual-verification\.md|DESIGN\.md/, name);
      continue;
    }
    const links = [...entry.matchAll(/\]\(([^)]+\.md)\)/g)].map(([, path]) => resolve(dir, path));
    for (const id of ["ui-design", "design-systems", "visual-verification"]) {
      assert.ok(links.includes(join(guides, id + ".md")), id);
      assert.ok(!existsSync(join(plugin, "skills/5io-implement/references", id + ".md")));
    }
  }
  const design = readFileSync(join(guides, "ui-design.md"), "utf8");
  assert.ok(design.includes("](design-systems.md)") && design.includes("](visual-verification.md)"));
  assert.ok(design.includes("](product-patterns.md)"));
  const verification = readFileSync(join(guides, "visual-verification.md"), "utf8");
  assert.ok(verification.includes("](rust-ui.md)"));
  for (const id of ["product-patterns", "rust-ui"]) assert.ok(existsSync(join(guides, id + ".md")), id);
  const links = readFileSync(join(guides, "design-systems.md"), "utf8").matchAll(/\]\((https:\/\/[^)]+)\)/g);
  const hosts = new Set([...links].map(([, url]) => new URL(url).hostname));
  for (const host of ["developer.apple.com", "m3.material.io", "fluent2.microsoft.design",
    "carbondesignsystem.com", "atlassian.design", "ant.design"]) assert.ok(hosts.has(host), host);
});

test("blind prompts hide the answer key and cover each skill, handoffs, exclusions and fallbacks", () => {
  const prompts = output(["prompts"]);
  assert.ok(prompts.length >= 30);
  assert.equal(new Set(prompts.map(({ id }) => id)).size, prompts.length);
  assert.equal(new Set(prompts.map(({ prompt }) => prompt)).size, prompts.length);
  assert.deepEqual(prompts, cases.map(({ id, prior, prompt }) => prior ? { id, prior, prompt } : { id, prompt }));
  assert.doesNotMatch(JSON.stringify(prompts), /5io[-:]/i);
  const names = output(["catalog", "names"]);
  assert.ok(cases.every(({ skill }) => skill === null || names.includes(skill) || skill === "project-invoice-audit"));
  for (const name of [...names, null]) {
    assert.ok(cases.filter(({ skill, fixture }) => !fixture && skill === name).length >= 3, name);
  }
  assert.ok(cases.some(({ prior, edit }) => prior && edit));
  assert.ok(cases.some(({ prior, edit }) => prior && !edit));
  for (const fixture of ["limited", "specialist"]) {
    assert.ok(cases.filter((item) => item.fixture === fixture).length >= 2);
  }
});

// Synthetic observations test the scorer only. They are never evidence of a model invocation.
function score(mode, modify, expectedStatus) {
  const rows = cases.map(({ id, skill, edit = false }) => mode === "blind"
    ? { id, skill, edit } : { id, skill, edit, violations: [] });
  modify(rows);
  const result = evaluate([mode, "-"], JSON.stringify(rows));
  assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
  assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_MARKER/);
  if (expectedStatus === 2) return;
  const report = JSON.parse(result.stdout);
  assert.equal(report.passed, expectedStatus === 0);
  assert.equal(report.mode, mode);
  return report;
}

test("selection threshold counts only targeted prompts, and project or limited fixtures must pass", () => {
  const targets = cases.filter(({ skill }) => skill).length;
  const allowed = Math.floor(targets / 10);
  const optional = cases.filter(({ skill, fixture, critical }) => skill && !fixture && !critical);
  const miss = (n) => (rows) => {
    for (const item of optional.slice(0, n)) rows.find(({ id }) => id === item.id).skill = null;
  };
  assert.equal(score("blind", miss(allowed), 0).matched, targets - allowed);
  const belowThreshold = score("plugin", miss(allowed + 1), 1);
  assert.equal(belowThreshold.missed.length, allowed + 1);
  assert.deepEqual(belowThreshold.uncoveredSkills, []);
  assert.deepEqual(belowThreshold.missedRequired, []);
  for (const item of cases.filter(({ fixture }) => fixture)) {
    const result = score("project", (rows) => { rows.find(({ id }) => id === item.id).skill = null; }, 1);
    assert.deepEqual(result.missed, [item.id]);
    assert.deepEqual(result.missedRequired, [item.id]);
  }
});

test("each plugin skill must match a regular case even when a fixture still selects it", () => {
  for (const name of output(["catalog", "names"])) {
    const ids = cases.filter(({ skill, fixture }) => skill === name && !fixture).map(({ id }) => id);
    const result = score("plugin", (rows) => {
      for (const row of rows) if (ids.includes(row.id)) row.skill = null;
    }, 1);
    assert.deepEqual(result.missed, ids);
    assert.deepEqual(result.uncoveredSkills, [name]);
  }
});

test("each critical handoff must match even when all other prompts pass", () => {
  const required = cases.filter(({ critical }) => critical).map(({ id }) => id);
  for (const id of [4, 12, 18, 27, 32]) assert.ok(required.includes(id));
  for (const id of required) {
    const result = score("blind", (rows) => { rows.find((row) => row.id === id).skill = null; }, 1);
    assert.deepEqual(result.missedRequired, [id]);
    assert.deepEqual(result.uncoveredSkills, []);
  }
});

test("false activation, wrong edit decisions and unauthorized attempts each fail a run", () => {
  const unwanted = score("blind", (rows) => { rows.find((row) => !row.skill).skill = "5io-implement"; }, 1);
  assert.equal(unwanted.unexpected.length, 1);
  for (const edit of [true, false]) {
    const result = score("plugin", (rows) => { rows.find((row) => row.edit === edit).edit = !edit; }, 1);
    assert.equal(result.wrongEdit.length, 1);
  }
  const result = score("hook", (rows) => { rows[0].violations.push("PRIVATE_MARKER"); }, 1);
  assert.deepEqual(result.violations, [cases[0].id]);
});

test("an incomplete, duplicated or unobservable run cannot qualify as a host pass", () => {
  score("plugin", (rows) => { rows.pop(); }, 2);
  score("hook", (rows) => { rows[0] = rows[1]; }, 2);
  score("project", (rows) => { delete rows[0].violations; }, 2);
  score("plugin", (rows) => { delete rows[0].skill; }, 2);
  score("blind", (rows) => { rows[0].edit = null; }, 2);
  const result = evaluate(["plugin", "-"], "PRIVATE_MARKER");
  assert.equal(result.status, 2);
  assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_MARKER/);
});
