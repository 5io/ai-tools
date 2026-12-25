import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isolatedGitConfig } from "./git-config.mjs";

export const scopeScript = fileURLToPath(new URL(
  "../plugins/workflows/skills/5io-code-review/scripts/check-scope.mjs", import.meta.url,
));

// Git hooks can export absolute paths to the caller's repository and index.
// Keep those and the user's Git configuration out of every fixture subprocess.
const fixtureEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
const configDir = mkdtempSync(join(tmpdir(), "5io-git-"));
process.once("exit", () => rmSync(configDir, { recursive: true, force: true }));
Object.assign(fixtureEnv, isolatedGitConfig(configDir));

export function run(cwd, file, args, { env, input } = {}) {
  const result = spawnSync(file, args, { cwd, input, encoding: "utf8", env: { ...fixtureEnv, ...env } });
  if (result.error) throw result.error;
  return result;
}

export function git(repo, ...args) {
  const result = run(repo, "git", args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

export function write(repo, path, content) {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

export function fixture(context) {
  const repo = mkdtempSync(join(tmpdir(), "5io-"));
  context.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, "init", "-q");
  git(repo, "config", "user.name", "5io fixture");
  git(repo, "config", "user.email", "fixture@example.invalid");
  git(repo, "config", "core.autocrlf", "false");
  git(repo, "config", "commit.gpgsign", "false");
  return repo;
}

export function review(repo, args, expectedStatus = 0) {
  const result = run(repo, process.execPath, [scopeScript, ...args]);
  assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}
