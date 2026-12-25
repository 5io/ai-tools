import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

const { GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA, GITHUB_REPOSITORY, GITHUB_OUTPUT,
  GITHUB_STEP_SUMMARY, RUNNER_TEMP, VERIFIED_TREE } = process.env;
const mode = process.argv[2];
assert.ok(["prepare", "publish"].includes(mode) && process.argv.length === 3, "Expected prepare or publish");
assert.ok(GITHUB_EVENT_NAME === "workflow_dispatch" && GITHUB_REF === "refs/heads/main",
  "Only manual releases from main are allowed");
assert.match(GITHUB_SHA, /^[a-f0-9]{40}$/);
assert.ok(GITHUB_REPOSITORY && GITHUB_OUTPUT && RUNNER_TEMP, "Missing Actions environment");
if (mode === "publish") assert.match(VERIFIED_TREE, /^[a-f0-9]{40}$/);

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
  assert.equal(git("show", "-s", "--format=%s", sha), title(version));
  assert.deepEqual(git("diff", "--name-only", parent, sha).split("\n").sort(), [...manifests].sort());
  for (const file of manifests) {
    const before = manifestAt(parent, file);
    assert.equal("v" + before.version, previous);
    assert.deepEqual(manifestAt(sha, file), { ...before, version });
  }
  git("diff", "--check", parent, sha);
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
  if (resume) {
    // A push succeeded but creating the GitHub Release did not. Finish that version first.
    assert.equal(git("describe", "--first-parent", "--tags", "--abbrev=0", "--match", "v[0-9]*", tagged + "^"),
      previous, "Unexpected unpublished tags. Check release history.");
    checkVersionCommit(tagged, previous, lastTag.slice(1));
    if (GITHUB_SHA !== tagged) git("switch", "--detach", tagged);
  } else {
    check("--stamp-version");
    const version = JSON.parse(readFileSync(manifests[0], "utf8")).version;
    git("add", "--", ...manifests);
    git("-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
      "commit", "-m", title(version));
  }
  const sha = commit("HEAD");
  const version = manifestAt(sha).version;
  const tag = "v" + version;
  if (!resume) checkVersionCommit(sha, previous, version);
  check("--check-release", previous.slice(1));
  const tree = git("rev-parse", "HEAD^{tree}");
  if (mode === "publish") assert.equal(tree, VERIFIED_TREE, "Candidate changed. Start a new run from main.");
  return { sha, tree, tag, version, previous, resume };
}

function archive({ version, sha, previous }) {
  const zip = join(RUNNER_TEMP, "5io-workflows-" + version + ".zip");
  git("archive", "--format=zip", "--output=" + zip, sha, "--",
    ".agents/plugins/marketplace.json", ".claude-plugin/marketplace.json", ".codebuddy-plugin/marketplace.json",
    "AGENTS.md", "LICENSE", "README.md", "plugins/workflows", checker, "templates",
    "tests/routing/README.md", "tests/routing/cases.json");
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

function publish({ sha, tag, version, previous, resume }, zip) {
  const existing = JSON.parse(gh("release", "list", "--limit", "100", "--json", "tagName,isDraft"))
    .find((item) => item.tagName === tag);
  assert.ok(!existing || (resume && existing.isDraft), "Conflicting GitHub release: " + tag);
  if (!resume) {
    git("tag", tag, sha);
    git("push", "--atomic", "origin", sha + ":refs/heads/main", "refs/tags/" + tag);
  }
  assert.equal(git("ls-remote", "--exit-code", "origin", "refs/tags/" + tag).split("\t")[0], sha,
    "Remote tag does not point to the verified release commit");
  const url = "https://github.com/" + GITHUB_REPOSITORY;
  const marker = "<!-- 5io-workflows " + sha + " -->";
  if (!existing) {
    const notes = "下载 `" + basename(zip) + "`，解压后从根目录按[本版安装说明](" + url + "/blob/" +
      tag + "/README.md#安装)添加本地市场。\n\n" + marker;
    gh("release", "create", tag, zip, "--verify-tag", "--title", "5io Workflows " + version,
      "--generate-notes", "--notes-start-tag", previous, "--notes", notes);
  } else {
    // gh may have created a draft before a failed upload. Never overwrite unrelated assets.
    const draft = JSON.parse(gh("release", "view", tag, "--json", "body,assets"));
    assert.ok(draft.body.includes(marker), "Refusing to publish a draft from another source");
    if (draft.assets.length === 0) gh("release", "upload", tag, zip);
    else {
      assert.equal(draft.assets.length, 1);
      assert.equal(draft.assets[0].name, basename(zip));
      assert.equal(draft.assets[0].digest, "sha256:" + createHash("sha256").update(readFileSync(zip)).digest("hex"));
    }
    gh("release", "edit", tag, "--draft=false", "--latest", "--verify-tag");
  }
  log("Published [" + tag + "](" + url + "/releases/tag/" + tag + ") at " + sha +
    ". Codex and Claude Code upgrades verified. WorkBuddy CLI not tested.");
}

const release = prepare(gh("release", "view", "--json", "tagName", "--jq", ".tagName"));
if (release) {
  const zip = archive(release);
  if (mode === "prepare") {
    appendFileSync(GITHUB_OUTPUT,
      "previous=" + release.previous + "\ncandidate=" + release.sha + "\ntree=" + release.tree + "\n");
    log("Prepared " + release.previous + " → " + release.tag + " with tree " + release.tree + ".");
  } else publish(release, zip);
}
