import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { publishRelease } from "./github-release.mjs";

const { GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA, GITHUB_REPOSITORY, GITHUB_OUTPUT,
  GITHUB_STEP_SUMMARY, RUNNER_TEMP, CANDIDATE_SHA, VERIFIED_TREE } = process.env;
const mode = process.argv[2];
assert.ok(["prepare", "verify", "publish"].includes(mode) && process.argv.length === 3, "Expected prepare, verify or publish");
assert.ok(GITHUB_EVENT_NAME === "workflow_dispatch" && GITHUB_REF === "refs/heads/main",
  "Only manual releases from main are allowed");
assert.match(GITHUB_SHA, /^[a-f0-9]{40}$/);
assert.ok(GITHUB_REPOSITORY && GITHUB_OUTPUT && RUNNER_TEMP, "Missing Actions environment");
const bundleDirectory = join(RUNNER_TEMP, "release");
const bundle = join(bundleDirectory, "candidate.bundle");
if (mode !== "prepare") {
  assert.match(CANDIDATE_SHA, /^[a-f0-9]{40}$/);
  assert.match(VERIFIED_TREE, /^[a-f0-9]{40}$/);
}

const manifests = ["plugin.json", ".claude-plugin/plugin.json", ".codebuddy-plugin/plugin.json"]
  .map((name) => "plugins/workflows/" + name);
const command = (program, ...args) => execFileSync(program, args, { encoding: "utf8" }).trim();
const git = (...args) => command("git", ...args);
const gh = (...args) => command("gh", ...args);
const commit = (ref) => git("rev-parse", "--verify", ref + "^{commit}");
const manifestAt = (ref, file = manifests[0]) => JSON.parse(git("show", ref + ":" + file));
const checker = "scripts/check-marketplace.mjs";
const check = (...args) => execFileSync(process.execPath, [checker, ...args], { stdio: "inherit" });
const title = (version) => "Release 5io Workflows " + version;
const tagPattern = /^v\d+\.\d+\.\d+$/;
process.env.GH_REPO = GITHUB_REPOSITORY;

function log(message) {
  console.log(message);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, message + "\n\n");
}

function checkVersionCommit(sha, previous, version) {
  const parent = sha + "^";
  assert.equal(git("show", "-s", "--format=%P", sha), commit(parent), "Expected a single release parent");
  assert.equal(git("show", "-s", "--format=%s", sha), title(version));
  assert.deepEqual(git("diff", "--name-only", parent, sha).split("\n").sort(), [...manifests].sort());
  for (const file of manifests) {
    const before = manifestAt(parent, file);
    assert.equal("v" + before.version, previous);
    assert.deepEqual(manifestAt(sha, file), { ...before, version });
  }
  git("diff", "--check", parent, sha);
}

// Import objects without moving any refs. Do not run candidate code until its
// identity has been checked against the outputs of the read-only prepare job.
function importCandidate() {
  assert.equal(git("bundle", "unbundle", bundle), CANDIDATE_SHA + " HEAD", "Unexpected candidate bundle");
  assert.equal(commit(CANDIDATE_SHA), CANDIDATE_SHA);
  assert.equal(git("rev-parse", CANDIDATE_SHA + "^{tree}"), VERIFIED_TREE, "Candidate tree changed");
  return CANDIDATE_SHA;
}

function selectCandidate(sha) {
  if (commit("HEAD") !== sha) git("switch", "--detach", sha);
  assert.equal(commit("HEAD"), sha);
  assert.equal(git("status", "--porcelain"), "", "Candidate checkout must be clean");
}

function prepare(previous) {
  assert.match(previous, tagPattern);
  assert.equal(commit("HEAD"), GITHUB_SHA, "Expected the exact dispatch commit");
  const head = commit("refs/remotes/origin/main");
  const lastTag = git("describe", "--first-parent", "--tags", "--abbrev=0", "--match", "v[0-9]*", head);
  assert.match(lastTag, tagPattern);
  const tagged = commit("refs/tags/" + lastTag);
  assert.equal("v" + manifestAt("refs/tags/" + previous).version, previous, "Previous release tag mismatch");
  assert.equal("v" + manifestAt(tagged).version, lastTag, "Tagged manifest mismatch");
  assert.equal("v" + manifestAt(head).version, lastTag, "Unexpected version change on main");
  assert.equal(git("status", "--porcelain"), "", "Release checkout must be clean");
  // A retry may have been dispatched at the parent of an already-pushed version commit.
  if (GITHUB_SHA !== head) {
    assert.ok(tagged === head && commit(head + "^") === GITHUB_SHA, "main moved. Start a new run from main.");
  }
  if (lastTag === previous && head === tagged) {
    log("No changes since " + previous + ". Nothing to publish.");
    return;
  }
  const resume = lastTag !== previous;
  let sha;
  if (resume) {
    // A push succeeded but creating the GitHub Release did not. Finish that version first.
    assert.equal(git("describe", "--first-parent", "--tags", "--abbrev=0", "--match", "v[0-9]*", tagged + "^"),
      previous, "Unexpected unpublished tags. Check release history.");
    sha = tagged;
    if (mode === "publish") assert.equal(importCandidate(), tagged, "Pending release changed");
  } else if (mode === "publish") {
    sha = importCandidate();
    assert.equal(commit(sha + "^"), GITHUB_SHA, "Candidate is not based on the dispatch commit");
  } else {
    check("--stamp-version");
    const version = JSON.parse(readFileSync(manifests[0], "utf8")).version;
    git("add", "--", ...manifests);
    git("-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
      "commit", "-m", title(version));
    sha = commit("HEAD");
  }
  const version = manifestAt(sha).version;
  const tag = "v" + version;
  checkVersionCommit(sha, previous, version);
  selectCandidate(sha);
  check("--check-release", previous.slice(1));
  const tree = git("rev-parse", "HEAD^{tree}");
  return { sha, tree, tag, version, previous, resume };
}

function archive({ version, sha, previous, tag }) {
  const zip = join(RUNNER_TEMP, "5io-workflows-" + version + ".zip");
  const github = "https://github.com/" + GITHUB_REPOSITORY;
  const docs = github + "/blob/" + tag;
  const guide = `# 5io Workflows ${tag} 安装包

解压后按 [README](README.md#安装) 添加本地市场。安装包不含开发测试和发布工具。

维护或验证时，请在[本版完整源码](${github}/tree/${tag})根目录按[仓库约定](${docs}/AGENTS.md)和[技能选择验收](${docs}/tests/routing/README.md)操作。
`;
  git("archive", "--format=zip", "--output=" + zip, "--add-virtual-file=AGENTS.md:" + guide, sha, "--",
    ".agents/plugins/marketplace.json", ".claude-plugin/marketplace.json", ".codebuddy-plugin/marketplace.json",
    "LICENSE", "README.md", "plugins/workflows", checker, "templates");
  const unpacked = mkdtempSync(join(RUNNER_TEMP, "check-market-"));
  try {
    // macOS unzip can corrupt UTF-8 template names in Git ZIPs.
    if (process.platform === "darwin") command("ditto", "-x", "-k", zip, unpacked);
    else command("unzip", "-q", zip, "-d", unpacked);
    command(process.execPath, join(unpacked, checker), "--check-release", previous.slice(1));
  } finally {
    rmSync(unpacked, { recursive: true, force: true });
  }
  return zip;
}

function main() {
  if (mode === "verify") {
    assert.equal(commit("HEAD"), GITHUB_SHA);
    selectCandidate(importCandidate());
    log("Testing release commit " + CANDIDATE_SHA + " with tree " + VERIFIED_TREE + ".");
    return;
  }
  const release = prepare(gh("release", "view", "--json", "tagName", "--jq", ".tagName"));
  if (!release) return;
  const zip = archive(release);
  if (mode === "prepare") {
    mkdirSync(bundleDirectory, { recursive: true });
    // Only send the version commit. Its parent is already in the full checkout.
    git("bundle", "create", bundle, "HEAD", "^HEAD^");
    appendFileSync(GITHUB_OUTPUT,
      "previous=" + release.previous + "\ncandidate=" + release.sha + "\ntree=" + release.tree + "\n");
    log("Prepared " + release.previous + " → " + release.tag + " with tree " + release.tree + ".");
  } else {
    const url = publishRelease(release, zip, { git, gh, repository: GITHUB_REPOSITORY });
    log("Published [" + release.tag + "](" + url + ") at " + release.sha +
      ". Codex and Claude Code upgrades verified. WorkBuddy CLI not tested.");
  }
}

main();
