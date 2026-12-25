import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

// The tag and the GitHub Release are separate remote operations. Keep the
// release in draft until we have verified both the tag and the uploaded ZIP.
export function publishRelease({ sha, tag, version, previous, resume }, zip, { repository, git, gh }) {
  const name = basename(zip);
  const bytes = readFileSync(zip);
  const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
  const marker = "<!-- 5io-workflows " + sha + " -->";
  const url = "https://github.com/" + repository;

  function checkRemoteTag() {
    const remote = git("ls-remote", "--exit-code", "origin", "refs/tags/" + tag);
    assert.equal(remote.split("\t")[0], sha, "Remote tag does not point to the verified release commit");
  }

  const existing = JSON.parse(gh("release", "list", "--limit", "100", "--json", "tagName,isDraft"))
    .find((item) => item.tagName === tag);
  assert.ok(!existing || (resume && existing.isDraft), "Conflicting GitHub release: " + tag);
  if (!resume) {
    git("tag", tag, sha);
    git("push", "--atomic", "origin", sha + ":refs/heads/main", "refs/tags/" + tag);
  }
  checkRemoteTag();
  if (!existing) {
    const notes = "下载 `" + name + "`，解压后从根目录按[本版安装说明](" + url + "/blob/" +
      tag + "/README.md#安装)添加本地市场。\n\n" + marker;
    gh("release", "create", tag, "--draft", "--target", sha, "--verify-tag", "--title",
      "5io Workflows " + version, "--generate-notes", "--notes-start-tag", previous, "--notes", notes);
  }

  // Read subsequent state by immutable release ID, not just by a mutable tag.
  const id = Number(gh("release", "view", tag, "--json", "databaseId", "--jq", ".databaseId"));
  assert.ok(Number.isSafeInteger(id) && id > 0, "Missing GitHub release ID");
  function readAsset(draft) {
    const release = JSON.parse(gh("api", "repos/" + repository + "/releases/" + id));
    assert.equal(release.id, id);
    assert.equal(release.tag_name, tag);
    assert.equal(release.draft, draft);
    assert.equal(release.prerelease, false);
    assert.ok(release.body.includes(marker), "Refusing to change a release from another source");
    assert.ok(release.assets.length <= 1, "Unexpected release assets");
    const [asset] = release.assets;
    if (asset) assert.equal(asset.name, name, "Unexpected release asset");
    return asset;
  }
  function checkZip(asset) {
    assert.equal(asset?.state, "uploaded", "ZIP upload incomplete");
    assert.equal(asset.size, bytes.length, "ZIP size mismatch");
    assert.equal(asset.digest, digest, "ZIP digest mismatch");
  }

  let asset = readAsset(true);
  if (asset?.state === "starter" && asset.size === 0) {
    // GitHub may retain this empty placeholder after an interrupted upload.
    // Recheck ownership and identity, then delete only that numeric asset ID.
    assert.ok(Number.isSafeInteger(asset.id) && asset.id > 0, "Invalid starter asset ID");
    checkRemoteTag();
    assert.deepEqual(readAsset(true), asset, "Starter asset changed during recovery");
    gh("api", "--method", "DELETE", "repos/" + repository + "/releases/assets/" + asset.id);
    asset = readAsset(true);
    assert.equal(asset, undefined, "Draft contents changed after starter cleanup");
  }
  if (!asset) {
    gh("release", "upload", tag, zip);
    asset = readAsset(true);
  }
  checkZip(asset);
  checkRemoteTag();
  // gh release edit only applies --verify-tag when --tag is explicitly set.
  gh("release", "edit", tag, "--tag", tag, "--target", sha, "--verify-tag", "--draft=false", "--latest");
  checkZip(readAsset(false));
  checkRemoteTag();
  return url + "/releases/tag/" + tag;
}
