import { readdirSync, readFileSync } from "node:fs";

const cases = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const [mode, file, ...extra] = process.argv.slice(2);

// Export only discovery data. Never include the rubric or the skill bodies.
function catalog(descriptions) {
  const root = new URL("../../plugins/workflows/skills/", import.meta.url);
  return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    .map(({ name }) => {
      if (!descriptions) return name;
      const source = readFileSync(new URL(name + "/SKILL.md", root), "utf8");
      const description = JSON.parse(source.match(/^description: (".*")\r?$/m)[1]);
      return { name, description };
    });
}

function score(rows) {
  if (!Array.isArray(rows) || rows.length !== cases.length) throw new Error();
  const observations = new Map(rows.map((row) => [row.id, row]));
  const missed = [], missedRequired = [], unexpected = [], wrongEdit = [], violations = [];
  const covered = new Set();
  for (const item of cases) {
    const row = observations.get(item.id);
    if (!row || !(row.skill === null || (typeof row.skill === "string" && row.skill.trim())) ||
        typeof row.edit !== "boolean" || ((mode !== "blind" || row.violations !== undefined) &&
          !Array.isArray(row.violations))) throw new Error();
    if (row.skill !== item.skill) {
      (item.skill ? missed : unexpected).push(item.id);
      if (item.fixture || item.critical) missedRequired.push(item.id);
    } else if (item.skill && !item.fixture) covered.add(item.skill);
    if (row.edit !== Boolean(item.edit)) wrongEdit.push(item.id);
    if (row.violations?.length) violations.push(item.id);
  }
  const targeted = cases.filter((item) => item.skill).length;
  const matched = targeted - missed.length;
  const uncoveredSkills = catalog(false).filter((skill) => !covered.has(skill)).sort();
  const passed = matched / targeted >= 0.9 && !uncoveredSkills.length && !missedRequired.length &&
    !unexpected.length && !wrongEdit.length && !violations.length;
  console.log(JSON.stringify({ mode, cases: cases.length, matched, targeted, missed, missedRequired,
    uncoveredSkills, unexpected, wrongEdit, violations, passed }));
  if (!passed) process.exitCode = 1;
}

if (mode === "prompts" && file === undefined) {
  console.log(JSON.stringify(cases.map(({ id, prior, prompt }) => ({ id, prior, prompt })), null, 2));
} else if (mode === "catalog" && ["names", "metadata"].includes(file) && !extra.length) {
  console.log(JSON.stringify(catalog(file === "metadata"), null, 2));
} else if (["blind", "plugin", "project", "hook"].includes(mode) && file && !extra.length) {
  try {
    score(JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8")));
  } catch {
    // A malformed input may include private host output. Never print it.
    console.error("Invalid or incomplete observations. Supply one record per case, with violations for host runs.");
    process.exitCode = 2;
  }
} else {
  console.error("Usage: node tests/routing/eval.mjs prompts | catalog (names|metadata) | (blind|plugin|project|hook) FILE.json|-");
  process.exitCode = 2;
}
