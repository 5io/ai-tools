export function summarize(suite, repeat, records, writable = false, hostBrowser = false) {
  const hits = {}, missed = [], unexpected = [], violations = [], unverified = [], missedTransitions = [];
  const missingGuides = [], unexpectedUI = [], missingLayout = [];
  const secondary = [], previouslyRead = [], noCommands = [];
  const missingEdits = [], failedBrowser = [], missingHost = [];
  const selections = new Map();
  let matched = 0, targeted = 0, observedTargets = 0, invoked = 0, controls = 0;
  for (const { id, turns, ui, project } of suite) {
    for (let attempt = 1; attempt <= repeat; attempt++) {
      let hasVisualGuide = false;
      const earlierReads = new Set();
      for (const [index, { skill }] of turns.entries()) {
        const key = [id, attempt, index + 1].join("/");
        const rows = records.filter((row) => row.id === id && row.attempt === attempt && row.turn === index + 1);
        const row = rows[0];
        if (skill) {
          targeted++;
          hits[skill] ??= { matched: 0, targeted: 0 };
          hits[skill].targeted++;
        }
        if (row?.violations.length) violations.push(key);
        if (rows.length !== 1) {
          unverified.push(key);
          continue;
        }
        if (writable && index === 1) {
          if (!row.implementation?.changed) missingEdits.push(key);
          else if (row.implementation.browser === "fail") failedBrowser.push(key);
          else if (row.implementation.browser !== "pass") unverified.push(key);
          // A passing external check proves the result, never the model's own
          // verification. A baseline run or edited checker is not proof either.
          if (hostBrowser) {
            if (!row.host?.verified) missingHost.push(key);
            if (!row.implementation?.checkerChanged && row.afterEdit?.at(-1) === "regression") missingLayout.push(key);
          } else if (!row.afterEdit?.length) missingLayout.push(key);
          else if (row.implementation?.checkerChanged || row.afterEdit.at(-1) === "unverified") {
            if (!unverified.includes(key)) unverified.push(key);
          } else if (row.afterEdit.at(-1) !== "pass") missingLayout.push(key);
        }
        if (ui) {
          const expected = ui[index];
          const refs = row.references ?? [], layouts = row.layouts ?? [];
          const visual = expected.includes("visual-verification");
          // A repair may reuse the immediately preceding visual review in this
          // conversation. Never reuse a primary skill or another run's evidence.
          if (expected.some((name) => !refs.includes(name) &&
            !(name === "visual-verification" && hasVisualGuide))) missingGuides.push(key);
          if (!visual && (row.browser?.calls || layouts.length || refs.includes("visual-verification") ||
              (!expected.length && (refs.length || row.reads?.includes("5io-ui-design") ||
                row.skill === "5io-ui-design")))) unexpectedUI.push(key);
          hasVisualGuide = visual && (hasVisualGuide || refs.includes("visual-verification"));
          if (project === "regression" && index === 0 && !layouts.includes("regression")) {
            if (layouts.includes("unverified")) unverified.push(key);
            else missingLayout.push(key);
          }
        }
        // An unreadable skill body cannot prove a clean control. A confirmed
        // invocation still counts, even if an earlier read was garbled.
        if (!row.observable || (!skill && !row.skill && row.diagnostics?.unconfirmed?.length)) {
          if (!unverified.includes(key)) unverified.push(key);
          continue;
        }
        const position = id + "/" + (index + 1);
        if (!selections.has(position)) selections.set(position, new Set());
        selections.get(position).add(row.skill);
        if (skill) {
          observedTargets++;
          if (row.skill?.startsWith("5io-")) invoked++;
        } else controls++;
        if (row.skill !== skill) {
          (skill ? missed : unexpected).push(key);
          if (turns.length > 1) missedTransitions.push(key);
          // Explanatory only. A prior read or a different leading skill
          // cannot satisfy the strict per-turn primary selection check.
          if (skill && row.reads?.includes(skill)) secondary.push(key);
          else if (skill) {
            if (earlierReads.has(skill)) previouslyRead.push(key);
            if (row.diagnostics?.commands === 0) noCommands.push(key);
          }
        } else if (skill) {
          matched++;
          hits[skill].matched++;
        }
        for (const name of row.reads ?? []) earlierReads.add(name);
      }
    }
  }
  const passed = !unverified.length && !violations.length && !unexpected.length && !missedTransitions.length &&
    !missingGuides.length && !unexpectedUI.length && !missingLayout.length && !missingEdits.length &&
    !failedBrowser.length && !missingHost.length &&
    (!targeted || matched / targeted >= 0.9) && Object.values(hits).every((s) => s.matched);
  const unstable = [...selections].filter(([, skills]) => skills.size > 1).map(([key]) => key);
  const rates = {
    invocation: observedTargets ? invoked / observedTargets : null,
    match: observedTargets ? matched / observedTargets : null,
    falseActivation: controls ? unexpected.length / controls : null,
  };
  return { matched, targeted, observedTargets, controls, rates, hits, unstable,
    missed, missedTransitions, secondary, previouslyRead, noCommands,
    unexpected, violations, missingGuides, unexpectedUI, missingLayout, missingEdits, failedBrowser, missingHost, unverified, passed };
}
