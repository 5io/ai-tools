import assert from "node:assert/strict";
import test from "node:test";
import {
  chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync,
  rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixture, run, write } from "./helpers.mjs";

const checker = "scripts/check-marketplace.mjs";
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const manifests = ["", ".claude-plugin", ".codebuddy-plugin"].map((host) =>
  join("plugins/workflows", host, "plugin.json"));
const setVersion = (path, version) => writeFileSync(path, JSON.stringify({ ...read(path), version }));

function marketplaceFixture(context) {
  const repo = fixture(context);
  const source = fileURLToPath(new URL("../", import.meta.url));
  for (const path of [".agents", ".claude-plugin", ".codebuddy-plugin", ".github", "plugins", "scripts", "templates",
    "README.md", "AGENTS.md", "tests/routing/README.md"]) {
    cpSync(join(source, path), join(repo, path), { recursive: true });
  }
  const check = (...args) => run(repo, process.execPath, [checker, ...args]);
  return { repo, check };
}

test("marketplace branding preserves the 5io@ai-tools install ID across hosts", (context) => {
  const { repo, check } = marketplaceFixture(context);
  const initial = check();
  assert.equal(initial.status, 0, initial.stderr);
  for (const host of [".agents/plugins", ".claude-plugin", ".codebuddy-plugin"]) {
    const path = join(repo, host, "marketplace.json");
    const original = readFileSync(path, "utf8");
    const catalog = JSON.parse(original);
    assert.equal(catalog.name, "ai-tools");
    assert.ok(catalog.plugins.some(({ name }) => name === "5io"));
    if (host === ".agents/plugins") {
      assert.equal(catalog.interface.displayName, "5io AI Tools");
      catalog.interface.displayName = "AI Tools";
    } else {
      catalog.name = "5io-ai-tools";
    }
    writeFileSync(path, JSON.stringify(catalog));
    const result = check();
    assert.equal(result.status, 1);
    assert.match(result.stderr, host === ".agents/plugins" ? /marketplace display name/ : /Marketplace ID differs/);
    writeFileSync(path, original);
  }
});

test("marketplace stamps one increasing version for all hosts", (context) => {
  const { repo, check } = marketplaceFixture(context);
  const [portable, claude, codebuddy] = manifests.map((path) => join(repo, path));

  const stampAt = (iso) => {
    const freeze = `const RealDate = Date; globalThis.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [${JSON.stringify(iso)}])); }
    };`;
    return run(repo, process.execPath, [
      "--import", "data:text/javascript," + encodeURIComponent(freeze),
      checker, "--stamp-version",
    ]);
  };
  const setAllVersions = (version) => {
    for (const path of [portable, claude, codebuddy]) setVersion(path, version);
  };
  const expectStamp = (iso, expected) => {
    const result = stampAt(iso);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read(portable).version, expected);
    assert.equal(read(claude).version, expected);
    assert.equal(read(codebuddy).version, expected);
    assert.equal(check().status, 0);
  };

  setAllVersions("0.4.0");
  const lock = join(repo, ".stamp-version.lock");
  mkdirSync(lock);
  assert.match(stampAt("2026-12-05T16:00:00Z").stderr, /EEXIST/);
  assert.equal(read(portable).version, "0.4.0");
  rmdirSync(lock);
  expectStamp("2026-12-05T16:00:00Z", "26.1206.44001");
  expectStamp("2026-12-06T15:59:59Z", "26.1206.44002");
  expectStamp("2026-12-06T16:00:00Z", "26.1207.44101");
  assert.match(stampAt("2026-12-05T16:00:00Z").stderr, /precedes existing version/);
  assert.equal(read(portable).version, "26.1207.44101");

  setAllVersions("26.1206.44098");
  expectStamp("2026-12-06T01:00:00Z", "26.1206.44099");
  assert.match(stampAt("2026-12-06T02:00:00Z").stderr, /limit \(99\)/);
  assert.equal(read(portable).version, "26.1206.44099");
  expectStamp("2026-12-06T16:00:00Z", "26.1207.44101");

  setAllVersions("0.4.0");
  expectStamp("2028-02-28T16:00:00Z", "28.229.16001");
  expectStamp("2028-02-29T16:00:00Z", "28.301.16101");
  expectStamp("2028-12-31T16:00:00Z", "29.101.10101");
  setAllVersions("29.229.16001");
  assert.match(check().stderr, /Invalid release date/);
  setAllVersions("29.101.10100");
  assert.match(check().stderr, /Invalid release sequence/);
  setAllVersions("29.101.10101");
  setVersion(claude, "0.4.0");
  assert.equal(check().status, 1);
  setAllVersions("29.101.10101");
  setVersion(codebuddy, "0.4.0");
  assert.match(check().stderr, /\.codebuddy-plugin/);
  setAllVersions("29.101.10101");

  const codebuddyCatalog = join(repo, ".codebuddy-plugin/marketplace.json");
  const catalog = read(codebuddyCatalog);
  catalog.plugins[0].version = "0.4.0";
  writeFileSync(codebuddyCatalog, JSON.stringify(catalog));
  assert.match(check().stderr, /not marketplace entries/);
});

test("release checks require a newer version without changing any manifest", (context) => {
  const { repo, check } = marketplaceFixture(context);
  const paths = manifests.map((path) => join(repo, path));
  const snapshot = () => paths.map((path) => readFileSync(path, "utf8"));
  for (const path of paths) setVersion(path, "29.101.10102");
  const original = snapshot();
  assert.equal(check().status, 0);
  assert.equal(check("--check-release").status, 1);
  assert.match(check("--check-release", "invalid").stderr, /Invalid release version/);
  for (const previous of ["29.101.10102", "29.101.10103", "30.101.10101"]) {
    const result = check("--check-release", previous);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /newer than/);
  }
  for (const previous of ["28.1231.46699", "29.101.10101"]) {
    const result = check("--check-release", previous);
    assert.equal(result.status, 0, result.stderr);
  }
  assert.deepEqual(snapshot(), original);
});

test("branding sync regenerates stale metadata and missing icons", (context) => {
  const { repo, check } = marketplaceFixture(context);
  const branding = "plugins/workflows/assets/skill-branding.json";
  const metadata = "plugins/workflows/skills/5io-plan/agents/openai.yaml";
  const sourceIcon = "plugins/workflows/assets/5io-plan.svg";
  const installedIcon = "plugins/workflows/skills/5io-plan/assets/icon.svg";
  const brandingConfig = read(join(repo, branding));
  brandingConfig["5io-plan"] = "Test the regenerated description";
  write(repo, branding, JSON.stringify(brandingConfig));
  assert.match(check().stderr, /Stale or missing skill branding/);
  assert.equal(check("--sync-branding").status, 0);
  assert.match(readFileSync(join(repo, metadata), "utf8"), /Test the regenerated description/);

  const svg = readFileSync(join(repo, sourceIcon), "utf8").replace("#71869c", "#798da2");
  write(repo, sourceIcon, svg);
  rmSync(join(repo, installedIcon));
  assert.match(check().stderr, /Stale or missing skill branding/);
  assert.equal(check("--sync-branding").status, 0);
  assert.equal(readFileSync(join(repo, installedIcon), "utf8"), svg.replaceAll("\r\n", "\n"));
  assert.equal(check().status, 0);
});

test("marketplace rejects missing links and stale README install IDs", (context) => {
  const { repo, check } = marketplaceFixture(context);
  const skill = "plugins/workflows/skills/5io-plan/SKILL.md";
  const skillText = readFileSync(join(repo, skill), "utf8");
  write(repo, skill, skillText + "\n[Missing script](scripts/missing.mjs)\n");
  assert.match(check().stderr, /missing\.mjs/);
  write(repo, skill, skillText);
  write(repo, "README.md", "[Missing doc](templates/missing.md)\n");
  assert.match(check().stderr, /missing\.md/);
  write(repo, "README.md", "codex plugin add stale@ai-tools\n");
  assert.match(check().stderr, /Unknown install ID/);
});

test("Codex branding references square SVGs inside the plugin and each skill", () => {
  const plugin = fileURLToPath(new URL("../plugins/workflows/", import.meta.url));
  const { logo, composerIcon } = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8"))
    .extensions["com.openai"].interface;

  function checkIcon(owner, path) {
    assert.match(path, /^\.\/assets\/[\w-]+\.svg$/);
    const svg = readFileSync(join(owner, path), "utf8");
    const dimensions = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
    assert.ok(dimensions, path);
    assert.equal(dimensions[1], dimensions[2], path);
    assert.ok(Number(dimensions[1]) >= 48, path);
    return svg;
  }

  checkIcon(plugin, logo);
  checkIcon(plugin, composerIcon);
  const skills = readdirSync(join(plugin, "skills"), { withFileTypes: true }).filter((entry) => entry.isDirectory());
  const glyphs = new Set();
  for (const { name } of skills) {
    const skill = join(plugin, "skills", name);
    const yaml = readFileSync(join(skill, "agents/openai.yaml"), "utf8");
    for (const field of ["icon_small", "icon_large"]) {
      const path = yaml.match(new RegExp(`^  ${field}: "([^"]+)"$`, "m"))?.[1];
      assert.ok(path, `${name}: ${field}`);
      const svg = checkIcon(skill, path);
      if (field === "icon_small") {
        assert.ok(!glyphs.has(svg), `${name}: duplicate skill icon`);
        glyphs.add(svg);
      }
    }
  }
});

test("branding rejects linked inputs and outputs even when their contents match", (context) => {
  const { repo, check } = marketplaceFixture(context);
  const outside = join(repo, "external-file");
  for (const path of ["assets/skill-branding.json", "assets/5io-plan.svg", "skills/5io-plan/agents/openai.yaml"]) {
    const file = join(repo, "plugins/workflows", path);
    renameSync(file, outside);
    try {
      symlinkSync(outside, file, "file");
    } catch (error) {
      if (process.platform === "win32" && error.code === "EPERM") return context.skip("File symlinks unavailable");
      throw error;
    }
    assert.match(check().stderr, /symbolic link/i);
    if (path.endsWith(".yaml")) write(repo, "external-file", "Preserve this file");
    const original = readFileSync(outside);
    const result = check("--sync-branding");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /symbolic link/i);
    assert.deepEqual(readFileSync(outside), original);
    rmSync(file);
    renameSync(outside, file);
  }
});

test("branding validates every output directory before writing and recreates missing directories", (context) => {
  const { repo, check } = marketplaceFixture(context);
  const plugin = join(repo, "plugins/workflows");
  const outside = join(repo, "external-directory");
  const assets = join(plugin, "skills/5io-plan/assets");
  const earlier = "skills/5io-bug-fix/agents/openai.yaml";
  mkdirSync(outside);
  rmSync(assets, { recursive: true });
  symlinkSync(outside, assets, process.platform === "win32" ? "junction" : "dir");
  assert.match(check().stderr, /symbolic link/i);
  write(plugin, earlier, "Not yet regenerated");
  assert.equal(check("--sync-branding").status, 1);
  assert.equal(existsSync(join(outside, "icon.svg")), false);
  assert.equal(readFileSync(join(plugin, earlier), "utf8"), "Not yet regenerated");
  rmSync(assets);
  assert.equal(check("--sync-branding").status, 0);
  assert.equal(check().status, 0);
});

test("version stamping leaves all manifests intact on failure and can be retried", (context) => {
  const { repo, check } = marketplaceFixture(context);
  const snapshot = () => manifests.map((path) => readFileSync(join(repo, path), "utf8"));
  for (const path of manifests) setVersion(join(repo, path), "0.4.0");
  const originals = snapshot();
  const expectNoChanges = () => {
    assert.deepEqual(snapshot(), originals);
    assert.equal(existsSync(join(repo, ".stamp-version.lock")), false);
  };
  const second = join(repo, manifests[1]);
  chmodSync(second, 0o444);
  try {
    assert.equal(check("--stamp-version").status, 1);
    expectNoChanges();
  } finally {
    chmodSync(second, 0o644);
  }

  // Fail after the first replacement, independently of platform permissions.
  const interruptStamp = (failOn) => {
    const inject = `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const rename = fs.renameSync;
      const failOn = ${JSON.stringify(failOn)};
      let count = 0;
      fs.renameSync = (source, target) => {
        if (target.endsWith("plugin.json") && failOn.includes(++count)) {
          throw new Error("Simulated replacement failure");
        }
        rename(source, target);
      };
      syncBuiltinESMExports();
    `;
    return run(repo, process.execPath, [
      "--import", "data:text/javascript," + encodeURIComponent(inject), checker, "--stamp-version",
    ]);
  };
  const failed = interruptStamp([2]);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Simulated replacement failure/);
  expectNoChanges();
  const retry = check("--stamp-version");
  assert.equal(retry.status, 0, retry.stderr);
  assert.notEqual(JSON.parse(snapshot()[0]).version, "0.4.0");
  assert.equal(check().status, 0);

  const previous = snapshot()[0];
  const blocked = interruptStamp([2, 3]);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /Rollback incomplete.*\.stamp-version\.lock/);
  assert.equal(readFileSync(join(repo, ".stamp-version.lock", manifests[0]), "utf8"), previous);
});
