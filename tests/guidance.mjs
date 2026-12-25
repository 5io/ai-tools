import assert from "node:assert/strict";
import { mkdirSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fixture, git, review, run, write } from "./helpers.mjs";

const script = fileURLToPath(new URL(
  "../plugins/workflows/skills/5io-govern/scripts/check-guidance.mjs", import.meta.url,
));
const skill = (name) => `---\nname: ${name}\ndescription: >\n  Use for examples.\n---\n\n# Guide\n`;
function check(repo, args = [], expected = 0, input) {
  const result = run(repo, process.execPath, [script, ...args], { input });
  assert.equal(result.status, expected, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

test("guidance check works without project conventions and validates packaged skills on request", (context) => {
  const repo = fixture(context);
  assert.equal(check(repo).documents, 0);
  write(repo, "example/assets/notes.md", "[unrelated](ignored.md)\n");
  const empty = check(repo, ["--skills", "./example/"]);
  assert.equal(empty.documents, 0);
  assert.match(empty.warnings.join("\n"), /No skill entry points/);
  const project = fileURLToPath(new URL("../", import.meta.url));
  const packaged = check(project, ["--skills", "plugins/workflows/skills"]);
  assert.ok(packaged.skills > 0);
  assert.deepEqual(packaged.errors, []);
});

test("standalone skills can lack companions while explicitly selected packages require their links", (context) => {
  const repo = fixture(context);
  const source = ".agents/skills/plan/SKILL.md";
  const text = skill("plan") + "[handoff](../implement/SKILL.md)\n";
  write(repo, source, text);
  assert.match(check(repo).warnings.join("\n"), /unavailable companion/);
  assert.match(check(repo, ["--skills", ".agents/skills"], 1).errors.join("\n"), /broken link/);
  write(repo, source, text + "[own helper](scripts/missing.mjs)\n");
  assert.match(check(repo, [], 1).errors.join("\n"), /broken link/);
});

test("only root skill directories are readable under Claude and CodeBuddy configuration", (context) => {
  const repo = fixture(context);
  for (const host of [".claude", ".codebuddy"]) {
    write(repo, host + "/skills/example/SKILL.md", skill("example") +
      "[Local](references/help.md#guide) [Private](../../settings.md#missing)\n");
    write(repo, host + "/skills/example/references/help.md", "# Guide\n");
    write(repo, host + "/settings.md", "PRIVATE_MARKER\n");
    const report = check(repo, ["--skills", "./" + host + "/skills"]);
    assert.equal(report.skills, 1);
    assert.equal(report.documents, 2);
    assert.equal(report.warnings.length, 1);
    assert.match(report.warnings[0], /skipped private path/);
    write(repo, host + "/settings.json", '{"changes":[]}');
    assert.equal(run(repo, process.execPath, [script, "--changes", "./" + host + "/settings.json"]).status, 2);
    for (const path of [host + "/settings", "nested/" + host + "/skills", host + "/skills-backup"]) {
      write(repo, path + "/example/SKILL.md", skill("example"));
      assert.equal(run(repo, process.execPath, [script, "--skills", path]).status, 2);
    }
  }
});

test("guidance rejects unterminated metadata quotes and accepts quoted descriptions with comments", (context) => {
  const repo = fixture(context);
  const define = (name, text) => write(repo, ".agents/skills/" + name + "/SKILL.md",
    "---\nname: " + name + "\ndescription: " + text + "\n---\n");
  define("single", "'It''s a guide.' # comment");
  define("double", '"Read the \\"guide\\"." # comment');
  assert.equal(check(repo).skills, 2);
  define("broken-single", "'No closing quote");
  define("broken-double", '"No closing quote');
  define("escaped", '"Escaped at end\\"');
  const report = check(repo, [], 1);
  assert.equal(report.errors.length, 3);
  for (const error of report.errors) assert.match(error, /invalid or missing description/);
});

test("guidance checks skill metadata, links and headings while ignoring code samples and URLs", (context) => {
  const repo = fixture(context);
  write(repo, ".agents/skills/build/SKILL.md", skill("build"));
  write(repo, ".agents/skills/build/references/help.md", "## 如何 Run\n\n[Back](../SKILL.md#guide)\n");
  write(repo, "AGENTS.md", [
    "[Info](.agents/skills/build/references/help.md#%E5%A6%82%E4%BD%95-run)",
    "[Site](https://example.invalid/guide) and [URL](<https://example.invalid>) and `[code](ignored.md)`",
    "~~~md", "[example](missing.md)", "~~~",
  ].join("\n"));
  assert.equal(check(repo).documents, 3);
  write(repo, ".agents/skills/other/SKILL.md", skill("build"));
  write(repo, ".agents/skills/empty/SKILL.md", '---\nname: empty\ndescription: ""\n---\n');
  write(repo, ".agents/rules/review.md", "[bad](../skills/build/SKILL.md#missing)\n[bad](gone.md)\n");
  const report = check(repo, [], 1);
  for (const issue of ["duplicate skill", "directory", "description", "broken anchor", "broken link"]) {
    assert.match(report.errors.join("\n"), new RegExp(issue, "i"));
  }
});

test("index gaps and changes to both rename paths prompt review without failing or writing", (context) => {
  const repo = fixture(context);
  write(repo, ".agents/knowledge/README.md", "[one](one.md) [duplicate](./one.md#topic)\n");
  write(repo, ".agents/knowledge/one.md", "# Topic\nReview `src/old.js`.\n");
  write(repo, ".agents/knowledge/two.md", "Review `src/new/`.\n");
  write(repo, ".agents/knowledge/three.md", "Review `src/newer/`.\n");
  write(repo, "src/old.js", "export default true;\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Original");
  mkdirSync(join(repo, "src/new"));
  renameSync(join(repo, "src/old.js"), join(repo, "src/new/item.js"));
  git(repo, "add", "-A");
  const input = JSON.stringify(review(repo, ["--mode", "staged"]));
  const before = git(repo, "status", "--porcelain");
  const report = check(repo, ["--changes", "-"], 0, input);
  assert.equal(git(repo, "status", "--porcelain"), before);
  assert.deepEqual(report.review.sort(), [".agents/knowledge/one.md", ".agents/knowledge/two.md"]);
  assert.match(report.warnings.join("\n"), /duplicate.*one\.md/i);
  assert.match(report.warnings.join("\n"), /missing.*two\.md/i);
  write(repo, "scope.json", input);
  assert.deepEqual(check(repo, ["--changes", "scope.json"]).review.sort(), report.review);
  assert.deepEqual(check(repo, ["--changes", "./scope.json"]).review.sort(), report.review);
});

test("guidance does not follow links outside the project or echo file contents or malformed input", (context) => {
  const repo = fixture(context);
  const other = fixture(context);
  write(other, "private.md", "# private-marker\n");
  write(repo, ".agents/knowledge/note.md", "[outside](../../%2e%2e/private-marker.md)\n[secret](../../.env)\n");
  symlinkSync(other, join(repo, ".agents/rules"), process.platform === "win32" ? "junction" : "dir");
  const result = check(repo, [], 1);
  assert.equal(result.documents, 1);
  assert.ok(result.errors.length > 0);
  assert.doesNotMatch(JSON.stringify(result), /private-marker/);
  for (const args of [["--skills", "../outside"], ["--changes", ".agents/rules/input.json"], ["--changes", "-"]]) {
    const invalid = run(repo, process.execPath, [script, ...args], { input: '{"private-marker":' });
    assert.equal(invalid.status, 2);
    assert.doesNotMatch(invalid.stderr + invalid.stdout, /private-marker/);
  }
});
