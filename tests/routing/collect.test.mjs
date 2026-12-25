import assert from "node:assert/strict";
import test from "node:test";
import { collectTurn } from "./codex.mjs";

const command = (aggregatedOutput, overrides) => ({
  type: "commandExecution", id: "read", status: "completed", source: "agent",
  command: "cat references/visual-verification.md", cwd: "/sample", exitCode: 0, aggregatedOutput, ...overrides,
});
const event = (item, method = "item/completed") => ({ method, params: { threadId: "t", turnId: "b", item } });
const snapshot = (items, overrides) => ({ method: "turn/completed", params: { threadId: "t",
  turn: { id: "b", status: "completed", itemsView: "full", items, ...overrides } } });
const collect = (...events) => collectTurn("t", "b", () => events.shift());

test("live completion callbacks invalidate old pages before subsequent events and exclude other turns", async () => {
  const change = { type: "fileChange", id: "patch", status: "completed", changes: [{ path: "index.html" }] };
  const unrelated = event({ ...change, id: "other" });
  unrelated.params.turnId = "previous";
  const events = [unrelated, event(change, "item/started"), event(change), event(command("check")), snapshot([])];
  const seen = [];
  await collectTurn("t", "b", () => {
    if (events.length === 2) assert.deepEqual(seen, ["patch"]);
    return events.shift();
  }, (item) => seen.push(item.id));
  assert.deepEqual(seen, ["patch", "read"]);
});

test("full snapshots supplement the same completed command without splicing outputs or changing order", async () => {
  const partial = command("aggregate");
  const second = command("second", { id: "two" });
  const delta = { method: "item/commandExecution/outputDelta",
    params: { threadId: "t", turnId: "b", itemId: "read", delta: "stream" } };
  const rows = await collect(event(partial, "item/started"), delta, event(second), event(partial),
    snapshot([second, command("final"), command("unobserved", { id: "extra" })]));
  assert.deepEqual(rows, [{ ...partial, streamedOutput: "stream", finalOutput: "final" }, second]);
  for (const duplicate of ["aggregate", "stream", " ", null, ["wrong type"]]) {
    const [row] = await collect(delta, event(partial), snapshot([command(duplicate)]));
    assert.deepEqual(row, { ...partial, streamedOutput: "stream" });
  }
  const [row] = await collect(event(command(null)), snapshot([command("final")]));
  assert.equal(row.aggregatedOutput, null);
  assert.equal(row.finalOutput, "final");
});

test("only a full snapshot of the observed thread and turn can confirm a command", async () => {
  const original = command("partial"), final = command("full");
  const foreign = snapshot([final]);
  foreign.params.threadId = "other";
  for (const scope of [{ itemsView: "summary" }, { itemsView: "notLoaded" }, { itemsView: undefined }, { items: null }]) {
    const rows = await collect(event(original), foreign, snapshot([final], { id: "a" }), snapshot([final], scope));
    assert.deepEqual(rows, [original]);
  }
  assert.deepEqual(await collect(event(original, "item/started"), snapshot([final])), []);
  assert.deepEqual(await collect(event(original), snapshot([final, final])), [original]);
  assert.deepEqual(await collect(event({ ...original, finalOutput: "injected" }), snapshot([])), [original]);
});

test("final output requires identical command identity and a completed agent invocation on both sides", async () => {
  for (const mismatch of [{ id: "other" }, { command: "cat other.md" }, { cwd: "/elsewhere" },
    { source: "unifiedExecInteraction" }, { type: "functionCallOutput" }, { status: "failed" }, { exitCode: 1 }]) {
    for (const [left, right] of [[mismatch, {}], [{}, mismatch]]) {
      const item = command("partial", left);
      assert.deepEqual(await collect(event(item), snapshot([command("final", right)])), [item]);
    }
  }
  for (const invalid of [{ id: "" }, { command: "" }, { cwd: undefined }, { source: "userShell" },
    { status: "inProgress" }, { status: "declined" }, { type: "agentMessage" }]) {
    const item = command("partial", invalid);
    assert.deepEqual(await collect(event(item), snapshot([command("final", invalid)])), [item]);
  }
});
