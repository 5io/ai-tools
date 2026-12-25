import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { devNull } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fixture, git, run, write } from "./helpers.mjs";

const source = fileURLToPath(new URL("../", import.meta.url));
const baseline = "24.101.10101";
const manifests = ["", ".claude-plugin", ".codebuddy-plugin"].map((host) =>
  ["plugins/workflows", host, "plugin.json"].filter(Boolean).join("/"));

function releaseFixture(context) {
  const root = fixture(context);
  const remote = join(root, "origin.git");
  git(root, "init", "--bare", "--initial-branch=main", remote);
  const seed = fixture(context);
  for (const path of [".agents", ".claude-plugin", ".codebuddy-plugin", ".github", "plugins", "scripts",
    "templates", "LICENSE", "README.md", "AGENTS.md", "tests/routing/README.md", "tests/routing/cases.json"]) {
    cpSync(join(source, path), join(seed, path), { recursive: true });
  }
  for (const file of manifests) {
    const manifest = JSON.parse(readFileSync(join(seed, file)));
    write(seed, file, JSON.stringify({ ...manifest, version: baseline }, null, 2) + "\n");
  }
  git(seed, "checkout", "-qb", "main");
  git(seed, "add", ".");
  git(seed, "commit", "-qm", "Published version");
  git(seed, "tag", "v" + baseline);
  git(seed, "push", "-q", remote, "main", "--tags");

  // Only simulate the GitHub API. The branch and tags are real refs in a disposable bare repo.
  write(root, "bin/gh", `#!/bin/sh
case "$1 $2" in
  "release view")
    if [ "$3" = "--json" ]; then echo 'v${baseline}'
    else printf '{"body":"<!-- 5io-workflows %s -->","assets":[]}' "$DRAFT_SHA"; fi ;;
  "release list")
    if [ -n "$DRAFT_TAG" ]; then printf '[{"tagName":"%s","isDraft":true}]' "$DRAFT_TAG"
    else echo '[]'; fi ;;
  "release create") printf '%s\\n' "$@" > "$RUNNER_TEMP/create"; exit 42 ;;
  "release upload"|"release edit") printf '%s\\n' "$@" >> "$RUNNER_TEMP/resume" ;;
  *) exit 99 ;;
esac
`);
  chmodSync(join(root, "bin/gh"), 0o755);
  function execute(mode, env = {}, status = 0) {
    const temp = mkdtempSync(join(root, "run-"));
    const repo = join(temp, "checkout");
    git(root, "clone", "-q", remote, repo);
    const sha = env.GITHUB_SHA ?? git(seed, "rev-parse", "HEAD").trim();
    git(repo, "checkout", "-q", "--detach", sha);
    const output = join(temp, "output");
    write(temp, "output", "");
    const result = spawnSync(process.execPath, ["scripts/release.mjs", mode], {
      cwd: repo, encoding: "utf8",
      env: {
        PATH: join(root, "bin") + ":" + process.env.PATH, HOME: root,
        LANG: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8",
        GIT_ALLOW_PROTOCOL: "file", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull,
        GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main",
        GITHUB_REPOSITORY: "example/test", GITHUB_SHA: sha,
        GITHUB_OUTPUT: output, RUNNER_TEMP: temp, ...env,
      },
    });
    if (result.error) throw result.error;
    assert.equal(result.status, status, result.stdout + result.stderr);
    const values = Object.fromEntries(readFileSync(output, "utf8").split("\n").filter(Boolean).map((line) => line.split("=")));
    return { repo, temp, ...values };
  }
  const refs = () => git(remote, "show-ref");
  return { seed, remote, refs, execute };
}

test("manual release gates writes and resumes the same version after a failed GitHub upload", {
  skip: process.platform === "win32" && "The release runner uses a POSIX gh shim and unzip",
}, (context) => {
  const { seed, remote, refs, execute } = releaseFixture(context);
  const published = refs();
  assert.equal(execute("prepare").tree, undefined);
  assert.equal(refs(), published);

  write(seed, "README.md", readFileSync(join(seed, "README.md"), "utf8") + "\nNew usage example.\n");
  git(seed, "commit", "-qam", "New usage example");
  git(seed, "push", "-q", remote, "main");
  const before = refs();
  execute("prepare", { GITHUB_REF: "refs/heads/other" }, 1);
  execute("prepare", { GITHUB_EVENT_NAME: "push" }, 1);
  execute("prepare", { GITHUB_SHA: git(seed, "rev-parse", "HEAD^").trim() }, 1);
  const { previous, tree, candidate, repo } = execute("prepare");
  assert.equal(previous, "v" + baseline);
  assert.equal(candidate, git(repo, "rev-parse", "HEAD").trim());
  assert.equal(tree, git(repo, "rev-parse", "HEAD^{tree}").trim());
  assert.deepEqual(git(repo, "diff", "--name-only", "HEAD^", "HEAD").trim().split("\n").sort(), manifests.toSorted());
  execute("publish", { VERIFIED_TREE: "0".repeat(40) }, 1);
  assert.equal(refs(), before);

  const { temp } = execute("publish", { VERIFIED_TREE: tree }, 1);
  const version = JSON.parse(git(remote, "show", "main:" + manifests[0])).version;
  const tag = "v" + version;
  assert.notEqual(tag, previous);
  assert.equal(git(remote, "rev-parse", tag), git(remote, "rev-parse", "main"));
  assert.equal(git(remote, "rev-parse", tag + "^{tree}").trim(), tree);
  const zip = join(temp, "5io-workflows-" + version + ".zip");
  assert.ok(existsSync(zip));
  const args = readFileSync(join(temp, "create"), "utf8").trim().split("\n");
  assert.ok(args.includes(tag) && args.includes("--verify-tag"));
  for (const file of manifests) {
    const entry = run(temp, "unzip", ["-p", zip, file]);
    assert.equal(entry.status, 0, entry.stderr);
    assert.equal(JSON.parse(entry.stdout).version, version);
  }
  const interrupted = refs();
  const retry = execute("prepare");
  assert.equal(retry.tree, tree);
  assert.equal(retry.candidate, git(remote, "rev-parse", tag).trim());
  const draft = { VERIFIED_TREE: tree, DRAFT_TAG: tag, DRAFT_SHA: retry.candidate };
  const unrelated = execute("publish", { ...draft, DRAFT_SHA: "0".repeat(40) }, 1);
  assert.ok(!existsSync(join(unrelated.temp, "resume")));
  const resumed = execute("publish", draft);
  assert.deepEqual(readFileSync(join(resumed.temp, "resume"), "utf8").trim().split("\n"), [
    "release", "upload", tag, join(resumed.temp, "5io-workflows-" + version + ".zip"),
    "release", "edit", tag, "--draft=false", "--latest", "--verify-tag",
  ]);
  assert.equal(refs(), interrupted);
});
