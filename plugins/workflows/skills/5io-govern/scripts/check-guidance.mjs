import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { posix as path } from "node:path";
import { parseArgs } from "node:util";

const errors = [], warnings = [], review = [];
const documents = new Map();
const index = ".agents/knowledge/README.md";
const decoder = new TextDecoder("utf-8", { fatal: true });
const maxDocumentSize = 512 * 1024;

function local(file) {
  return typeof file === "string" && !/[:\\\x00-\x1f]/.test(file) &&
    file.split("/").every((part) => part && part !== "." && part !== "..");
}

function sensitive(file) {
  const parts = file.split("/");
  return parts.some((part, index) => {
    if (index === 0 && [".claude", ".codebuddy"].includes(part)) return parts[1] !== "skills";
    return (part.startsWith(".") && ![".agents", ".github"].includes(part)) ||
      /^(?:logs?|node_modules|credentials?|secrets?|tokens?)(?:\.|$)/i.test(part) || /\.(?:env|key|pem|log)$/i.test(part);
  });
}

// Walk every component before reading. Never resolve untrusted links into another checkout.
function inspect(file) {
  if (!local(file) || sensitive(file)) return null;
  let current = "", stat;
  for (const part of file.split("/")) {
    current = path.join(current, part);
    stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return stat;
  }
  return stat;
}

function collect(file) {
  if (sensitive(file)) return;
  const stat = inspect(file);
  if (stat?.isSymbolicLink()) warnings.push("Skipped symbolic link: " + file);
  else if (stat?.isDirectory()) {
    for (const item of readdirSync(file, { withFileTypes: true })) {
      if (item.isDirectory() || item.isSymbolicLink() || item.name.endsWith(".md")) collect(path.join(file, item.name));
    }
  } else if (stat?.isFile()) {
    if (stat.size > maxDocumentSize) warnings.push("Skipped large document: " + file);
    else documents.set(file, decoder.decode(readFileSync(file)).replace(/\r\n?/g, "\n"));
  }
}

function collectSkills(directory, required) {
  const stat = inspect(directory);
  if (required && !stat?.isDirectory()) throw new Error();
  if (stat?.isSymbolicLink()) warnings.push("Skipped symbolic link: " + directory);
  const files = [];
  if (!stat?.isDirectory()) return files;
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const folder = path.join(directory, item.name);
    if (sensitive(folder)) continue;
    if (item.isSymbolicLink()) warnings.push("Skipped symbolic link: " + folder);
    if (!item.isDirectory()) continue;
    const file = path.join(folder, "SKILL.md");
    const entry = inspect(file);
    if (entry?.isSymbolicLink()) warnings.push("Skipped symbolic link: " + file);
    if (!entry?.isFile()) continue;
    collect(file);
    if (documents.has(file)) files.push(file);
    collect(path.join(folder, "references"));
  }
  if (required && !files.length) warnings.push("No skill entry points found in " + directory);
  return files;
}

function checkMetadata(files) {
  const names = new Map();
  for (const file of files) {
    const header = documents.get(file).match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1] ?? "";
    for (const key of ["name", "description"]) {
      const fields = [...header.matchAll(new RegExp("^" + key + ":[ \\t]*(.*)$", "gm"))];
      let value = fields[0]?.[1].trim() ?? "";
      if (/^[>|][-+]?$/.test(value)) {
        value = header.slice(fields[0].index + fields[0][0].length).match(/^\n[ \t]+(.+)/)?.[1].trim() ?? "";
      } else if (value.startsWith('"')) {
        value = value.match(/^"((?:[^"\\]|\\.)*)"(?:\s+#.*)?$/)?.[1].trim() ?? "";
      } else if (value.startsWith("'")) {
        value = value.match(/^'((?:[^']|'')*)'(?:\s+#.*)?$/)?.[1].trim() ?? "";
      } else {
        value = value.replace(/\s+#.*$/, "");
        if (/^(?:#|null$|~$)/i.test(value)) value = "";
      }
      if (fields.length !== 1 || !value) {
        errors.push(file + ": invalid or missing " + key);
      } else if (key === "name") {
        if (value !== path.basename(path.dirname(file))) errors.push(file + ": name differs from directory");
        if (names.has(value)) errors.push(file + ": duplicate skill with " + names.get(value));
        names.set(value, file);
      }
    }
  }
}

function changedPaths(source) {
  const paths = new Set();
  if (source === undefined) return paths;
  if (source !== "-") {
    source = source.replace(/^\.\//, "");
    if (!source.endsWith(".json") || !inspect(source)?.isFile()) throw new Error();
  }
  const data = JSON.parse(decoder.decode(readFileSync(source === "-" ? 0 : source)));
  if (!Array.isArray(data.changes)) throw new Error();
  if (data.unchecked?.length || data.filteredPaths?.length ||
    (["worktree", "unstaged"].includes(data.mode) && !data.includesUntracked)) {
    warnings.push("Change list may be incomplete");
  }
  for (const { path: file, oldPath } of data.changes) {
    for (const changed of oldPath === undefined ? [file] : [file, oldPath]) {
      if (!local(changed)) throw new Error();
      for (let part = changed; part !== "."; part = path.dirname(part)) paths.add(part);
    }
  }
  return paths;
}

function* prose(text) {
  let fence;
  for (const [i, line] of text.split("\n").entries()) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = undefined;
    } else if (marker) fence = marker;
    else yield [i + 1, line];
  }
}

function anchors(text) {
  const headings = new Set();
  for (const [, line] of prose(text)) {
    const title = /^ {0,3}#{1,6}\s+(.+)$/.exec(line)?.[1];
    if (title) {
      const slug = title.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}_ -]/gu, "").trim().replaceAll(" ", "-");
      let id = slug;
      for (let n = 1; headings.has(id); n++) id = slug + "-" + n;
      headings.add(id);
    }
    for (const [, id] of line.matchAll(/<a\s+(?:id|name)=["']([^"']+)["']/gi)) headings.add(id);
  }
  return headings;
}

function checkDocuments(changed, skills, standalone) {
  const indexed = new Map(), headingCache = new Map();
  for (const [file, text] of documents) {
    const references = new Set();
    for (const [number, line] of prose(text)) {
      const at = file + ":" + number;
      for (const [, code] of line.matchAll(/`([^`]+)`/g)) {
        references.add(code.replace(/^\.\//, "").replace(/\/$/, ""));
      }
      // Only inline destinations. Ignore remote URLs, code examples and reference-style markup.
      const plain = line.replace(/`[^`]*`/g, "");
      for (const [, enclosed, bare] of plain.matchAll(/\]\((?:<([^<>]+)>|([^()\s]+))(?:\s+"[^"]*")?\)/g)) {
        const raw = enclosed ?? bare;
        if (/^(?:[a-z][\w+.-]*:|\/)/i.test(raw)) continue;
        const [dest, anchor] = raw.split("#", 2);
        let name, fragment;
        try {
          name = decodeURIComponent(dest.split("?")[0]);
          fragment = decodeURIComponent(anchor ?? "");
        } catch {
          errors.push(at + ": invalid URL encoding");
          continue;
        }
        const target = name ? path.join(path.dirname(file), name).replace(/\/$/, "") : file;
        if (target === ".") continue;
        if (name.startsWith("/") || !local(target)) { errors.push(at + ": unsafe link"); continue; }
        if (sensitive(target)) { warnings.push(at + ": skipped private path"); continue; }
        references.add(target);
        if (file === index && name) indexed.set(target, (indexed.get(target) ?? 0) + 1);
        const stat = inspect(target);
        if (stat?.isSymbolicLink()) { warnings.push(at + ": unchecked symbolic link"); continue; }
        if (!stat) {
          // A standalone skill may refer to a companion the user did not install.
          const sibling = target.match(/^\.agents\/skills\/[^/]+(?=\/)/)?.[0];
          if (standalone && file.startsWith(".agents/skills/") && sibling && !inspect(sibling)) {
            warnings.push(at + ": unavailable companion skill");
          } else errors.push(at + ": broken link");
          continue;
        }
        if (!fragment || !target.endsWith(".md") || !stat.isFile()) continue;
        if (stat.size > maxDocumentSize) { warnings.push(at + ": unchecked anchor"); continue; }
        if (!headingCache.has(target)) {
          headingCache.set(target, anchors(documents.get(target) ?? decoder.decode(readFileSync(target))));
        }
        if (!headingCache.get(target).has(fragment)) errors.push(at + ": broken anchor");
      }
    }
    if ([...references].some((ref) => ref !== file && changed.has(ref))) review.push(file);
  }
  if (!documents.has(index)) return;
  const entries = [...documents.keys()].filter((file) => path.dirname(file) === path.dirname(index) && file !== index);
  if (skills.some((file) => indexed.has(file))) entries.push(...skills);
  for (const file of entries) {
    if (!indexed.has(file)) warnings.push("Missing index entry: " + file);
    else if (indexed.get(file) > 1) warnings.push("Duplicate index entry: " + file);
  }
}

try {
  const { values } = parseArgs({ options: { skills: { type: "string" }, changes: { type: "string" } } });
  const directory = (values.skills ?? ".agents/skills").replace(/^\.\//, "").replace(/\/$/, "");
  for (const file of ["AGENTS.md", ".agents/rules", ".agents/knowledge", ".agents/references"]) collect(file);
  const skills = collectSkills(directory, values.skills !== undefined);
  checkMetadata(skills);
  checkDocuments(changedPaths(values.changes), skills, values.skills === undefined);
  console.log(JSON.stringify({ documents: documents.size, skills: skills.length, errors, warnings, review }, null, 2));
  if (errors.length) process.exitCode = 1;
} catch {
  console.error("Cannot read guidance or inputs. Run from the project root with [--skills DIR] [--changes FILE.json|-].");
  process.exitCode = 2;
}
