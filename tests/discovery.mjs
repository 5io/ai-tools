import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fixture, git, run, write } from "./helpers.mjs";

const script = fileURLToPath(new URL(
  "../plugins/workflows/skills/5io-explore/scripts/project-discovery.mjs", import.meta.url,
));
const skill = (name, text) => `---\r\nname: ${name}\r\ndescription: "${text}"\r\n---\r\nBODY_MARKER`;

function discover(cwd, ...args) {
  const result = run(cwd, process.execPath, [script, ...args], { env: { PROJECT_TOKEN: "ENV_MARKER" } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.doesNotMatch(result.stdout, /[A-Z]+_MARKER/);
  return JSON.parse(result.stdout);
}

test("discovery uses the caller's checkout, including linked worktrees, without running project code", (context) => {
  const repo = fixture(context);
  git(repo, "commit", "-qm", "Base", "--allow-empty");
  git(repo, "worktree", "add", "--detach", "-q", "linked");
  const root = join(repo, "linked");
  const sub = join(root, "src");
  mkdirSync(sub);
  write(repo, "CLAUDE.md", "OTHER_MARKER");
  write(root, "AGENTS.md", "BODY_MARKER");
  write(root, ".agents/rules/接口.md", "BODY_MARKER");
  write(root, ".agents/knowledge/README.md", "BODY_MARKER");
  write(root, ".agents/skills/export/SKILL.md", skill("export", "生成周报。"));
  write(root, ".claude/skills/check/SKILL.md", skill("check", "Check changes."));
  write(root, "package.json", "INVALID_MARKER");
  write(root, ".codex/config.toml", "CONFIG_MARKER");
  write(root, ".codex/logs/debug.log", "LOG_MARKER");
  write(root, ".env", "ENV_MARKER");
  write(root, ".agents/skills/export/scripts/run.mjs", 'throw Error("CODE_MARKER")');
  const before = git(root, "status", "--porcelain", "-uall");
  const report = discover(sub);
  assert.deepEqual(report.entries, ["AGENTS.md", "package.json"]);
  assert.deepEqual(report.rules, [{ path: ".agents/rules/接口.md" }]);
  assert.deepEqual(report.knowledge, [".agents/knowledge/README.md"]);
  assert.deepEqual(report.skills, [
    { path: ".agents/skills/export/SKILL.md", name: "export", description: "生成周报。" },
    { path: ".claude/skills/check/SKILL.md", name: "check", description: "Check changes." },
  ]);
  assert.equal(report.incomplete, false);
  assert.deepEqual(discover(repo, "--repo", root), report);
  assert.equal(git(root, "status", "--porcelain", "-uall"), before);
});

test("non-Git projects work without optional definitions or a host, missing targets fail safely", (context) => {
  const repo = mkdtempSync(join(tmpdir(), "5io-discovery-"));
  context.after(() => rmSync(repo, { recursive: true, force: true }));
  write(repo, "README.md", "BODY_MARKER");
  assert.deepEqual(discover(repo), { entries: ["README.md"], rules: [], knowledge: [], skills: [], incomplete: false });
  const result = run(repo, process.execPath, [script, "--repo", "PATH_MARKER"]);
  assert.equal(result.status, 2);
  assert.doesNotMatch(result.stderr, /PATH_MARKER/);
  const fallback = discover(repo, "--repo", "PATH_MARKER", "--hook");
  assert.equal(fallback.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(fallback.hookSpecificOutput.additionalContext, /不可用/);
  assert.equal(fallback.continue, undefined);
});

test("SessionStart exposes bounded paths only, never descriptions, bodies, or malformed metadata", (context) => {
  const repo = fixture(context);
  const input = (name, content) => write(repo, `.agents/skills/${name}/SKILL.md`, content);
  input("normal", skill("normal", "Only display manually"));
  input("mismatch", skill("wrong-name", "BAD_MARKER"));
  input("invalid", skill("invalid", "password: BAD_MARKER"));
  input("unclosed", '---\nname: unclosed\ndescription: "BAD_MARKER\n---\n');
  input("duplicate", "---\nname: duplicate\ndescription: BAD_MARKER\ndescription: conflicting\n---\n");
  input("oversized", skill("oversized", "A".repeat(8192) + "BAD_MARKER"));
  input("broken", "BODY_MARKER");
  const report = discover(repo);
  assert.equal(report.incomplete, true);
  assert.deepEqual(report.skills.filter((s) => s.description).map((s) => s.name), ["normal"]);
  const template = JSON.parse(readFileSync(new URL("../templates/project-discovery/hooks.json", import.meta.url)));
  const handler = template.hooks.SessionStart[0].hooks[0];
  assert.equal(handler.type, "command");
  assert.match(handler.command, /project-discovery\.mjs" --hook$/);
  const hook = discover(repo, "--hook");
  assert.deepEqual(Object.keys(hook), ["hookSpecificOutput"]);
  assert.equal(hook.hookSpecificOutput.hookEventName, "SessionStart");
  const contextText = hook.hookSpecificOutput.additionalContext;
  assert.match(contextText, /\.agents\/skills\/normal\/SKILL\.md/);
  assert.doesNotMatch(contextText, /Only display manually|description/);
  for (let i = 0; i < 90; i++) input("sample-" + i, skill("sample-" + i, "使用示例".repeat(60)));
  assert.ok(JSON.stringify(discover(repo)).length <= 4000);
  const limited = discover(repo, "--hook").hookSpecificOutput.additionalContext;
  assert.ok(limited.length < 4100);
  assert.match(limited, /清单不完整/);
});

test("discovery ignores symlinks at the root, definition directory and skill levels", (context) => {
  const repo = fixture(context);
  const outside = fixture(context);
  const link = (source, target) => symlinkSync(source, target, process.platform === "win32" ? "junction" : "dir");
  write(outside, "skills/outside/SKILL.md", skill("outside", "OUTSIDE_MARKER"));
  link(outside, join(repo, ".agents"));
  mkdirSync(join(repo, ".claude"));
  link(join(outside, "skills"), join(repo, ".claude/skills"));
  mkdirSync(join(repo, ".github/skills"), { recursive: true });
  link(join(outside, "skills/outside"), join(repo, ".github/skills/outside"));
  const report = discover(repo);
  assert.equal(report.incomplete, true);
  assert.deepEqual(report.skills, []);
  assert.doesNotMatch(discover(repo, "--hook").hookSpecificOutput.additionalContext, /outside/i);
});
