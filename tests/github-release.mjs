import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { publishRelease } from "../scripts/github-release.mjs";

const sha = "a".repeat(40);
const version = "26.1213.44701";
const tag = "v" + version;
const name = "5io-workflows-" + version + ".zip";
const bytes = Buffer.from("fixture ZIP");
const uploaded = { id: 23, name, size: bytes.length, state: "uploaded",
  digest: "sha256:" + createHash("sha256").update(bytes).digest("hex") };
const starter = { id: 31, name, size: 0, state: "starter", digest: null };

// Simulate changes between API calls without a GitHub token or a real remote.
function scenario(context, { fresh = false, assets = [], after = () => {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), "5io-publish-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const zip = join(root, name);
  writeFileSync(zip, bytes);
  const calls = [];
  const remote = { sha };
  const release = { id: 17, tag_name: tag, draft: true, prerelease: false,
    body: "<!-- 5io-workflows " + sha + " -->", assets };
  function git(command, ...args) {
    if (command === "ls-remote") {
      assert.equal(args.at(-1), "refs/tags/" + tag);
      if (!remote.sha) throw new Error("Tag missing");
      return remote.sha + "\trefs/tags/" + tag;
    }
    assert.ok(fresh && ["tag", "push"].includes(command));
  }
  function gh(command, ...args) {
    if (command === "api") {
      if (args[0] === "--method") {
        assert.deepEqual(args, ["--method", "DELETE", "repos/example/test/releases/assets/31"]);
        assert.equal(release.assets[0].id, starter.id);
        calls.push("delete");
        release.assets = [];
        after("delete", release, remote);
        return "";
      }
      assert.deepEqual(args, ["repos/example/test/releases/17"]);
      const response = JSON.stringify(release);
      after("read", release, remote);
      return response;
    }
    assert.equal(command, "release");
    const [action] = args;
    if (action === "list") return JSON.stringify(fresh ? [] : [{ tagName: tag, isDraft: true }]);
    if (action === "view") return "17";
    assert.equal(args[1], tag);
    calls.push(action);
    if (action === "create" || action === "edit") {
      assert.ok(args.includes("--verify-tag"));
      assert.equal(args[args.indexOf("--target") + 1], sha);
      if (action === "create") {
        assert.ok(args.includes("--draft"));
        release.body = args[args.indexOf("--notes") + 1];
      } else {
        assert.equal(args[args.indexOf("--tag") + 1], tag);
        assert.ok(args.includes("--draft=false"));
        release.draft = false;
      }
    } else {
      assert.equal(action, "upload");
      assert.deepEqual(args, ["upload", tag, zip]);
      assert.equal(release.assets.length, 0);
      release.assets = [{ ...uploaded }];
    }
    after(action, release, remote);
  }
  const run = () => publishRelease({ sha, tag, version, previous: "v26.1206.44004", resume: !fresh },
    zip, { repository: "example/test", gh, git });
  return { calls, release, run };
}

test("new and resumed releases validate the tag, draft and published attachment", (context) => {
  const fresh = scenario(context, { fresh: true });
  assert.equal(fresh.run(), "https://github.com/example/test/releases/tag/" + tag);
  assert.deepEqual(fresh.calls, ["create", "upload", "edit"]);
  const complete = scenario(context, { assets: [uploaded] });
  complete.run();
  assert.deepEqual(complete.calls, ["edit"]);
});

test("a removed or moved tag during upload blocks publication on both paths", (context) => {
  for (const fresh of [true, false]) {
    for (const changed of [null, "b".repeat(40)]) {
      const s = scenario(context, { fresh, after(action, release, remote) {
        if (action === "upload") remote.sha = changed;
      } });
      assert.throws(s.run, /Tag missing|Remote tag/);
      assert.ok(!s.calls.includes("edit"));
    }
  }
});

test("upload or final release inconsistencies cannot report success", (context) => {
  for (const step of ["upload", "edit"]) {
    for (const alter of [
      (release) => { release.assets[0].digest = "different"; },
      (release) => { release.tag_name = "another-tag"; },
      (release) => { release.id++; },
      (release) => { release.draft = !release.draft; },
      (release, remote) => { remote.sha = "b".repeat(40); },
    ]) {
      const s = scenario(context, { after(action, release, remote) {
        if (action === step) alter(release, remote);
      } });
      assert.throws(s.run, assert.AssertionError);
      assert.equal(s.calls.at(-1), step);
    }
  }
});

test("only the verified draft's zero-byte starter is removed by asset ID and uploaded again", (context) => {
  const s = scenario(context, { assets: [starter] });
  s.run();
  assert.deepEqual(s.calls, ["delete", "upload", "edit"]);
  assert.equal(s.release.assets[0].digest, uploaded.digest);
});

test("recovery never replaces foreign, nonempty, malformed or ambiguous assets", (context) => {
  for (const assets of [
    [{ ...starter, size: 4 }], [{ ...starter, name: "other.zip" }], [{ ...starter, id: undefined }],
    [{ ...starter, id: -1 }], [{ ...starter, state: "uploaded" }], [{ ...starter, state: "uploading" }],
    [starter, uploaded], [{ ...uploaded, digest: "unrelated" }],
  ]) {
    const s = scenario(context, { assets });
    assert.throws(s.run);
    assert.deepEqual(s.calls, []);
  }
  for (const [field, value] of [["body", "unrelated"], ["draft", false], ["tag_name", "another-tag"]]) {
    const s = scenario(context, { assets: [starter] });
    s.release[field] = value;
    assert.throws(s.run);
    assert.deepEqual(s.calls, []);
  }
});

test("recovery stops if the remote asset changed before or after cleanup", (context) => {
  for (const step of ["read", "delete"]) {
    const s = scenario(context, { assets: [starter], after(action, release) {
      if (action === step) release.assets = [uploaded];
    } });
    assert.throws(s.run);
    assert.deepEqual(s.calls, step === "read" ? [] : ["delete"]);
  }
});
