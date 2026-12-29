import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isolatedGitConfig } from "./git-config.mjs";
import { fixture, git, run, write } from "./helpers.mjs";
import "./github-release.mjs";

const source = fileURLToPath(new URL("../", import.meta.url));
const baseline = "24.101.10101";
const manifests = ["", ".claude-plugin", ".codebuddy-plugin"].map((host) =>
  ["plugins/workflows", host, "plugin.json"].filter(Boolean).join("/"));

// Exercise the matrix checkout on Windows too, without a POSIX gh shim or unzip.
test("verification rejects a corrupt bundle and imports a candidate absent from the checkout", (context) => {
  const seed = fixture(context);
  const temp = fixture(context);
  const repo = join(temp, "checkout");
  write(seed, "version.txt", "baseline\n");
  git(seed, "add", ".");
  git(seed, "commit", "-qm", "Dispatch");
  git(temp, "clone", "-q", "--no-local", seed, repo);
  const dispatch = git(repo, "rev-parse", "HEAD").trim();
  write(seed, "version.txt", "candidate\n");
  git(seed, "commit", "-qam", "Candidate");
  const sha = git(seed, "rev-parse", "HEAD").trim();
  const tree = git(seed, "rev-parse", "HEAD^{tree}").trim();
  const verify = () => run(repo, process.execPath, [join(source, "scripts/release.mjs"), "verify"], {
    env: {
      GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main", GITHUB_REPOSITORY: "example/test",
      GITHUB_SHA: dispatch, CANDIDATE_SHA: sha, VERIFIED_TREE: tree, RUNNER_TEMP: temp,
      GITHUB_OUTPUT: join(temp, "output"), GITHUB_STEP_SUMMARY: join(temp, "summary"),
    },
  });
  write(temp, "release/candidate.bundle", "corrupt");
  assert.equal(verify().status, 1);
  assert.equal(git(repo, "rev-parse", "HEAD").trim(), dispatch);
  git(seed, "bundle", "create", join(temp, "release/candidate.bundle"), "HEAD", "^HEAD^");
  const result = verify();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(repo, "rev-parse", "HEAD").trim(), sha);
  assert.equal(readFileSync(join(repo, "version.txt"), "utf8").trim(), "candidate");
});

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
  write(root, "bin/gh", `#!/usr/bin/env node
const { existsSync, readFileSync, writeFileSync, appendFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { basename, join } = require("node:path");
const { DRAFT_TAG, DRAFT_SHA, RUNNER_TEMP } = process.env;
const args = process.argv.slice(2);
const path = (name) => join(RUNNER_TEMP, name);
const json = (value) => console.log(JSON.stringify(value));
switch (args[1]) {
  case "view":
    console.log(args[2] === "--json" ? "v${baseline}" : "123");
    break;
  case "list":
    json(DRAFT_TAG ? [{ tagName: DRAFT_TAG, isDraft: true }] : []);
    break;
  case "create":
    writeFileSync(path("create"), args.join("\\n"));
    process.exit(42);
  case "repos/example/test/releases/123":
    json({ id: 123, tag_name: DRAFT_TAG, draft: !existsSync(path("published")), prerelease: false,
      body: "<!-- 5io-workflows " + DRAFT_SHA + " -->",
      assets: existsSync(path("asset")) ? [JSON.parse(readFileSync(path("asset")))] : [] });
    break;
  case "upload": {
    const bytes = readFileSync(args[3]);
    writeFileSync(path("asset"), JSON.stringify({ id: 7, name: basename(args[3]), state: "uploaded",
      size: bytes.length, digest: "sha256:" + createHash("sha256").update(bytes).digest("hex") }));
    appendFileSync(path("resume"), args.join("\\n") + "\\n");
    break;
  }
  case "edit":
    writeFileSync(path("published"), "");
    appendFileSync(path("resume"), args.join("\\n") + "\\n");
    break;
  default: process.exit(99);
}
`);
  chmodSync(join(root, "bin/gh"), 0o755);
  function execute(mode, env = {}, status = 0, bundle) {
    const temp = mkdtempSync(join(root, "run-"));
    const repo = join(temp, "checkout");
    git(root, "clone", "-q", remote, repo);
    const sha = env.GITHUB_SHA ?? git(seed, "rev-parse", "HEAD").trim();
    git(repo, "checkout", "-q", "--detach", sha);
    const output = join(temp, "output");
    write(temp, "output", "");
    if (bundle) cpSync(bundle, join(temp, "release/candidate.bundle"));
    const result = spawnSync(process.execPath, ["scripts/release.mjs", mode], {
      cwd: repo, encoding: "utf8",
      env: {
        PATH: join(root, "bin") + ":" + process.env.PATH, HOME: root,
        LANG: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8",
        GIT_ALLOW_PROTOCOL: "file", ...isolatedGitConfig(temp),
        GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main",
        GITHUB_REPOSITORY: "example/test", GITHUB_SHA: sha,
        GITHUB_OUTPUT: output, RUNNER_TEMP: temp, ...env,
      },
    });
    if (result.error) throw result.error;
    assert.equal(result.status, status, result.stdout + result.stderr);
    const values = Object.fromEntries(readFileSync(output, "utf8").split("\n").filter(Boolean).map((line) => line.split("=")));
    return { repo, temp, bundle: join(temp, "release/candidate.bundle"), ...values };
  }
  const fromCandidate = (mode, prepared, env = {}, status = 0) => execute(mode, {
    VERIFIED_TREE: prepared.tree, CANDIDATE_SHA: prepared.candidate, ...env,
  }, status, prepared.bundle);
  const refs = () => git(remote, "show-ref");
  return { seed, remote, refs, execute, fromCandidate };
}

test("manual release gates writes and resumes the same version after a failed GitHub upload", {
  skip: process.platform === "win32" && "The release runner uses a POSIX gh shim and unzip",
}, (context) => {
  const { seed, remote, refs, execute, fromCandidate } = releaseFixture(context);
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
  const prepared = execute("prepare");
  const { previous, tree, candidate, repo } = prepared;
  assert.equal(previous, "v" + baseline);
  assert.equal(candidate, git(repo, "rev-parse", "HEAD").trim());
  assert.equal(tree, git(repo, "rev-parse", "HEAD^{tree}").trim());
  assert.deepEqual(git(repo, "diff", "--name-only", "HEAD^", "HEAD").trim().split("\n").sort(), manifests.toSorted());
  const verified = fromCandidate("verify", prepared);
  assert.equal(git(verified.repo, "rev-parse", "HEAD").trim(), candidate);
  assert.equal(git(verified.repo, "rev-parse", "HEAD^{tree}").trim(), tree);
  for (const mode of ["verify", "publish"]) {
    fromCandidate(mode, prepared, { VERIFIED_TREE: "0".repeat(40) }, 1);
    fromCandidate(mode, prepared, { CANDIDATE_SHA: "0".repeat(40) }, 1);
    execute(mode, { VERIFIED_TREE: tree, CANDIDATE_SHA: candidate }, 1);
  }
  assert.equal(refs(), before);

  const { temp } = fromCandidate("publish", prepared, {}, 1);
  const version = JSON.parse(git(remote, "show", "main:" + manifests[0])).version;
  const tag = "v" + version;
  assert.notEqual(tag, previous);
  assert.equal(git(remote, "rev-parse", tag).trim(), candidate);
  assert.equal(git(remote, "rev-parse", tag), git(remote, "rev-parse", "main"));
  assert.equal(git(remote, "rev-parse", tag + "^{tree}").trim(), tree);
  const filename = "5io-workflows-" + version + ".zip";
  const zip = join(temp, filename);
  assert.deepEqual(readFileSync(zip), readFileSync(join(prepared.temp, filename)));
  const listing = run(temp, "unzip", ["-Z1", zip]);
  assert.equal(listing.status, 0, listing.stderr);
  assert.doesNotMatch(listing.stdout, /^(tests\/|\.github\/|scripts\/(github-)?release\.mjs)/m);
  assert.match(listing.stdout, /^scripts\/check-marketplace\.mjs$/m);
  assert.match(listing.stdout, /^templates\/AGENTS\.md$/m);
  for (const guide of ["ui-design", "design-systems", "visual-verification", "product-patterns", "rust-ui"]) {
    const path = "plugins/workflows/skills/5io-ui-design/references/" + guide + ".md";
    const entry = run(temp, "unzip", ["-p", zip, path]);
    assert.equal(entry.status, 0, entry.stderr);
    assert.equal(entry.stdout, git(repo, "show", candidate + ":" + path));
  }
  const docs = run(temp, "unzip", ["-p", zip, "README.md", "AGENTS.md"]);
  assert.equal(docs.status, 0, docs.stderr);
  const github = "https://github.com/example/test";
  for (const path of ["AGENTS.md", "tests/routing/README.md"]) {
    assert.ok(docs.stdout.includes("](" + github + "/blob/" + tag + "/" + path + ")"));
  }
  assert.ok(docs.stdout.includes("](" + github + "/tree/" + tag + ")"));
  assert.doesNotMatch(docs.stdout, /\]\(tests\/|\bnode (?:--test )?tests\//);
  const args = readFileSync(join(temp, "create"), "utf8").trim().split("\n");
  assert.ok(args.includes(tag) && args.includes("--verify-tag") && args.includes("--draft"));
  assert.equal(args[args.indexOf("--target") + 1], candidate);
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
  const unrelated = fromCandidate("publish", retry, { ...draft, DRAFT_SHA: "0".repeat(40) }, 1);
  assert.ok(!existsSync(join(unrelated.temp, "resume")));
  const resumed = fromCandidate("publish", retry, draft);
  assert.deepEqual(readFileSync(join(resumed.temp, filename)), readFileSync(zip));
  assert.deepEqual(readFileSync(join(resumed.temp, "resume"), "utf8").trim().split("\n"), [
    "release", "upload", tag, join(resumed.temp, "5io-workflows-" + version + ".zip"),
    "release", "edit", tag, "--tag", tag, "--target", candidate, "--verify-tag", "--draft=false", "--latest",
  ]);
  assert.equal(refs(), interrupted);
});

test("a new dispatch after main advances verifies and finishes the pending version, not the next change", {
  skip: process.platform === "win32" && "The release runner uses a POSIX gh shim and unzip",
}, (context) => {
  const { seed, remote, execute, fromCandidate, refs } = releaseFixture(context);
  write(seed, "first-change.txt", "First release\n");
  git(seed, "add", ".");
  git(seed, "commit", "-qm", "Change A");
  git(seed, "push", "-q", remote, "main");
  const prepared = execute("prepare");
  fromCandidate("publish", prepared, {}, 1);
  git(seed, "pull", "--ff-only", "-q", remote, "main");
  const tag = "v" + JSON.parse(readFileSync(join(seed, manifests[0]))).version;
  write(seed, "next-change.txt", "Future release\n");
  git(seed, "add", ".");
  git(seed, "commit", "-qm", "Change C");
  git(seed, "push", "-q", remote, "main");
  const advanced = refs();
  const pending = execute("prepare");
  assert.equal(pending.candidate, prepared.candidate);
  const verified = fromCandidate("verify", pending);
  assert.equal(git(verified.repo, "rev-parse", "HEAD").trim(), prepared.candidate);
  assert.ok(!existsSync(join(verified.repo, "next-change.txt")));
  const published = fromCandidate("publish", pending, { DRAFT_SHA: pending.candidate, DRAFT_TAG: tag });
  assert.equal(git(published.repo, "rev-parse", "HEAD").trim(), prepared.candidate);
  assert.equal(refs(), advanced);
});
