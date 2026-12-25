import assert from "node:assert/strict";
import {
  accessSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const pluginDirectory = resolve(root, "plugins");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const marketplace = readJson(resolve(root, ".agents/plugins/marketplace.json"));
const companionHosts = [".claude-plugin", ".codebuddy-plugin"];
assert.equal(marketplace.name, "ai-tools");
assert.equal(marketplace.interface?.displayName, "5io AI Tools", "Unexpected Codex marketplace display name");
assert.ok(Array.isArray(marketplace.plugins) && marketplace.plugins.length > 0);
assert.ok(marketplace.plugins.every(({ version }) => version === undefined),
  "Define versions in plugin manifests, not marketplace entries");
for (const host of companionHosts) {
  const catalog = readJson(resolve(root, host, "marketplace.json"));
  assert.ok(catalog.plugins.every(({ version }) => version === undefined),
    "Define versions in plugin manifests, not marketplace entries");
  assert.equal(catalog.name, marketplace.name, `Marketplace ID differs: ${host}`);
  assert.ok(catalog.owner?.name?.trim(), `Missing marketplace owner: ${host}`);
  assert.deepEqual(
    catalog.plugins.map(({ name, source }) => [name, source]).sort(),
    marketplace.plugins.map(({ name, source }) => [name, source.path]).sort(),
    `Marketplace plugin IDs or source paths differ: ${host}`,
  );
}

const args = process.argv.slice(2);
const stamp = args[0] === "--stamp-version";
const syncBranding = args[0] === "--sync-branding";
const checkRelease = args[0] === "--check-release";
assert.ok(args.length === 0 || (args.length === 1 && (stamp || syncBranding)) ||
  (args.length === 2 && checkRelease),
  "Usage: node scripts/check-marketplace.mjs [--stamp-version | --sync-branding | --check-release PREVIOUS_VERSION]");
const lock = resolve(root, ".stamp-version.lock");
const clearLock = () => rmSync(lock, { recursive: true, force: true });
if (stamp) {
  mkdirSync(lock);
  process.on("exit", clearLock);
}
const publishedBaseline = "0.4.0";
const versionPattern = /^(0|[1-9]\d?)\.([1-9]\d{2,3})\.([1-4]\d{4})$/;
const pending = new Map();
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

function releaseDay(year, monthDay) {
  const month = Math.trunc(monthDay / 100);
  const day = monthDay % 100;
  const date = new Date(Date.UTC(year, month - 1, day));
  assert.ok(date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day, `Invalid release date: ${year}.${monthDay}`);
  const ordinal = (date.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1;
  return 10_000 + ordinal * 100;
}

function readVersion(version) {
  const match = typeof version === "string" && version.match(versionPattern);
  assert.ok(match, `Invalid release version: ${version}`);
  const [year, monthDay, patch] = match.slice(1).map(Number);
  const sequence = patch - releaseDay(2000 + year, monthDay);
  assert.ok(sequence >= 1 && sequence <= 99, `Invalid release sequence: ${version}`);
  // The five-digit patch already encodes the day of year and daily sequence.
  return { year, monthDay, sequence, order: year * 100_000 + patch };
}

function stampVersion(previous, now) {
  const parts = Object.fromEntries(clock.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
  assert.ok(parts.year >= 2000 && parts.year < 2100, "Two-digit release years require review at the century boundary");
  const year = parts.year % 100;
  const monthDay = parts.month * 100 + parts.day;
  let sequence = 1;
  if (previous !== publishedBaseline) {
    const old = readVersion(previous);
    assert.ok(year > old.year || (year === old.year && monthDay >= old.monthDay),
      `Release date precedes existing version: ${previous}`);
    if (year === old.year && monthDay === old.monthDay) sequence = old.sequence + 1;
  }
  assert.ok(sequence <= 99, "Daily release limit (99) reached");
  return `${year}.${monthDay}.${releaseDay(parts.year, monthDay) + sequence}`;
}

const now = new Date();
const previousRelease = checkRelease && args[1] !== publishedBaseline ? readVersion(args[1]) : null;

function writeVersions() {
  // Stage every replacement and its exact original before changing any live file.
  const staged = [];
  for (const [path, manifest] of pending) {
    assert.ok(statSync(path).mode & 0o222, `Read-only manifest: ${path}`);
    accessSync(path, constants.W_OK);
    const backup = resolve(lock, relative(root, path));
    const next = backup + ".new";
    mkdirSync(dirname(backup), { recursive: true });
    copyFileSync(path, backup, constants.COPYFILE_EXCL);
    copyFileSync(path, next, constants.COPYFILE_EXCL);
    writeFileSync(next, JSON.stringify(manifest, null, 2) + "\n");
    staged.push({ path, backup, next });
  }

  const replaced = [];
  try {
    for (const entry of staged) {
      renameSync(entry.next, entry.path);
      replaced.push(entry);
    }
  } catch (error) {
    const failures = [error];
    for (const { backup, path } of replaced.reverse()) {
      try {
        renameSync(backup, path);
      } catch (failure) {
        failures.push(failure);
      }
    }
    if (failures.length > 1) {
      process.off("exit", clearLock);
      throw new AggregateError(failures, `Rollback incomplete. Recover original manifests from ${lock}`);
    }
    throw error;
  }
}

function checkLinks(file, boundary, content = readFileSync(file, "utf8"), allowDirectory = false) {
  // shortcut: checks inline local links; extend when reference-style links are adopted.
  for (const [, path] of content.matchAll(/\]\(([^\s)#]+)(?:#[^)]*)?\)/g)) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) continue;
    const asset = realpathSync(resolve(dirname(file), decodeURIComponent(path)));
    assert.ok(asset.startsWith(boundary + sep), `Local link escapes its package: ${file}: ${path}`);
    assert.ok(allowDirectory || statSync(asset).isFile(), `Expected a linked file: ${file}: ${path}`);
  }
}

function checkedPath(base, ...parts) {
  const path = resolve(base, ...parts);
  assert.ok(path.startsWith(base + sep), `Path escapes ${base}: ${path}`);
  // Missing output directories are valid. Reject links, including dangling links, before mkdir or write.
  for (let entry = path; entry !== base; entry = dirname(entry)) {
    assert.ok(!lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink(), `Unexpected symbolic link: ${entry}`);
  }
  return path;
}

function syncSkillBranding(plugin, skills) {
  const config = readJson(checkedPath(plugin, "assets/skill-branding.json"));
  assert.deepEqual(Object.keys(config).sort(), skills.map(({ name }) => name).sort(),
    "Skill branding must match the packaged skill names");

  const generated = new Map();
  for (const { name } of skills) {
    const description = config[name];
    assert.ok(typeof description === "string" && description.trim() && !/[\r\n]/.test(description),
      "Invalid Codex skill description: " + name);
    const icon = "./assets/icon.svg";
    const manifest = [
      "# Generated from plugins/workflows/assets/skill-branding.json.",
      "interface:",
      "  display_name: " + JSON.stringify(name),
      "  short_description: " + JSON.stringify(description),
      "  icon_small: " + JSON.stringify(icon),
      "  icon_large: " + JSON.stringify(icon),
      "policy:",
      "  allow_implicit_invocation: true",
      "",
    ].join("\n");
    const svg = readFileSync(checkedPath(plugin, "assets", name + ".svg"), "utf8");
    generated.set(checkedPath(plugin, "skills", name, "agents/openai.yaml"), manifest);
    generated.set(checkedPath(plugin, "skills", name, icon), svg);
  }
  for (const [path, content] of generated) {
    if (syncBranding) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content.replaceAll("\r\n", "\n"));
    } else {
      assert.ok(existsSync(path) &&
        readFileSync(path, "utf8").replaceAll("\r\n", "\n") === content.replaceAll("\r\n", "\n"),
        "Stale or missing skill branding: " + path + ". Run --sync-branding.");
    }
  }
}

const pluginNames = new Set();
const packagePaths = new Set();
const skillNames = new Set();
for (const { name, source } of marketplace.plugins) {
  assert.match(name, /^5io(?:-[a-z0-9]+)*$/);
  assert.ok(!pluginNames.has(name), `Duplicate plugin: ${name}`);
  pluginNames.add(name);
  assert.equal(source.source, "local");
  const plugin = checkedPath(root, source.path);
  assert.equal(dirname(plugin), pluginDirectory, `Package must be inside plugins/: ${name}`);
  assert.ok(!packagePaths.has(plugin), `Duplicate package path: ${source.path}`);
  packagePaths.add(plugin);

  const realPlugin = realpathSync(plugin);
  const manifestPath = checkedPath(plugin, "plugin.json");
  const companionPaths = companionHosts.map((host) => checkedPath(plugin, host, "plugin.json"));
  const manifest = readJson(manifestPath);
  assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.equal(manifest.name, name);
  if (!stamp || manifest.version !== publishedBaseline) {
    const version = readVersion(manifest.version);
    if (previousRelease) assert.ok(version.order > previousRelease.order,
      `Release ${manifest.version} must be newer than ${args[1]} for ${name}`);
  }
  assert.ok(manifest.description?.trim(), `Missing description: ${name}`);
  const website = "https://5io.cc/ai-tools";
  const manifests = [[manifestPath, manifest]];
  for (const path of companionPaths) {
    const companion = readJson(path);
    for (const field of ["name", "version", "description"]) {
      assert.equal(companion[field], manifest[field], `Plugin ${field} differs: ${path}`);
    }
    assert.equal(companion.homepage, website, `Plugin homepage differs: ${path}`);
    manifests.push([path, companion]);
  }

  if (stamp) {
    const nextVersion = stampVersion(manifest.version, now);
    for (const [path, current] of manifests) pending.set(path, { ...current, version: nextVersion });
  }

  assert.equal(manifest.extensions?.["com.openai"]?.interface?.websiteURL, website, `Codex website differs: ${name}`);
  assert.ok(manifest.description.includes(website), `Missing website in description: ${name}`);

  const skills = readdirSync(checkedPath(plugin, "skills"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory());
  assert.ok(skills.length, `No skills in ${name}`);
  if (plugin === resolve(pluginDirectory, "workflows")) syncSkillBranding(plugin, skills);
  for (const { name: skill } of skills) {
    assert.match(skill, /^5io-[a-z0-9-]+$/);
    assert.ok(!skillNames.has(skill), `Duplicate skill: ${skill}`);
    skillNames.add(skill);
    const skillDirectory = resolve(plugin, "skills", skill);
    const content = readFileSync(resolve(skillDirectory, "SKILL.md"), "utf8");
    const header = content.match(/^---\r?\nname: ([a-z0-9-]+)\r?\ndescription: ("[^"\r\n]+")\r?\n---\r?\n/);
    assert.ok(header, `Invalid SKILL.md frontmatter: ${skill}`);
    assert.equal(header[1], skill);
    assert.ok(JSON.parse(header[2]).trim());
    assert.ok(content.slice(header[0].length).trim(), `Empty SKILL.md: ${skill}`);
    checkLinks(resolve(skillDirectory, "SKILL.md"), realPlugin, content);
  }
}

for (const entry of readdirSync(pluginDirectory, { withFileTypes: true })) {
  if (entry.isDirectory()) assert.ok(packagePaths.has(resolve(pluginDirectory, entry.name)), `Unlisted plugin: ${entry.name}`);
}
const readmePath = resolve(root, "README.md");
const readme = readFileSync(readmePath, "utf8");
checkLinks(readmePath, realpathSync(root), readme, true);
checkLinks(resolve(root, "AGENTS.md"), realpathSync(root), undefined, true);
for (const [, id] of readme.matchAll(/^(?:codex plugin add|(?:claude|codebuddy) plugin install) +(\S+)\r?$/gm)) {
  assert.ok([...pluginNames].some((name) => id === `${name}@${marketplace.name}`), `Unknown install ID in README: ${id}`);
}
if (stamp) writeVersions();
if (stamp) for (const path of marketplace.plugins.map(({source}) => source.path)) {
  console.log(`Version ${readJson(resolve(root, path, "plugin.json")).version}`);
}
console.log(`Marketplace ${marketplace.name}: ${pluginNames.size} plugin(s), ${skillNames.size} skill(s).`);
