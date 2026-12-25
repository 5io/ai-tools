import { readFileSync, writeFileSync } from "node:fs";

const nonempty = (value) => typeof value === "string" && value.trim().length > 0;

function validate({ version, title, goal, tasks }) {
  if (version !== 1 || !nonempty(title) || !nonempty(goal) || !Array.isArray(tasks) || !tasks.length) {
    throw new Error("Expected version 1, a title, a goal, and at least one task");
  }
  const byId = new Map();
  for (const task of tasks) {
    if (!task || !/^[A-Za-z][A-Za-z0-9-]*$/.test(task.id ?? "") ||
        typeof task.id !== "string" || byId.has(task.id) ||
        !nonempty(task.title) || !nonempty(task.acceptance) ||
        !["todo", "in_progress", "blocked", "done"].includes(task.status) ||
        !Array.isArray(task.dependsOn) || new Set(task.dependsOn).size !== task.dependsOn.length ||
        !Array.isArray(task.evidence) || !task.evidence.every(nonempty) ||
        !(task.status === "blocked" ? nonempty(task.blockedReason) : task.blockedReason === null) ||
        (task.status === "done" && task.evidence.length === 0)) {
      throw new Error("Invalid task: " + (task?.id ?? "(missing ID)"));
    }
    byId.set(task.id, task);
  }

  const visited = new Set();
  const active = new Set();
  function visit(task) {
    if (active.has(task.id)) throw new Error("Dependency cycle at " + task.id);
    if (visited.has(task.id)) return;
    active.add(task.id);
    for (const id of task.dependsOn) {
      const dependency = byId.get(id);
      if (!dependency) throw new Error(task.id + " has an unknown dependency: " + id);
      if (task.status === "done" && dependency.status !== "done") {
        throw new Error(task.id + " is done but its dependency is unfinished: " + id);
      }
      visit(dependency);
    }
    active.delete(task.id);
    visited.add(task.id);
  }
  for (const task of tasks) visit(task);
}

try {
  const [, , command, file, ...extra] = process.argv;
  if (!["init", "check"].includes(command) || !file || extra.length) {
    throw new Error("Usage: node milestone.mjs init|check <file.json> (init reads JSON from stdin)");
  }
  const bytes = readFileSync(command === "init" ? 0 : file);
  const record = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  validate(record);
  if (command === "init") writeFileSync(file, JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ version: record.version, tasks: record.tasks.length }));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
