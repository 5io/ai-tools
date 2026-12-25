// Only expose tool categories and counters. URLs, parameters, tool output,
// screenshots and any unrelated MCP identifiers remain inside the probe.
const tools = {
  playwright: new Set(["browser_navigate", "browser_resize", "browser_snapshot", "browser_click",
    "browser_press_key", "browser_evaluate", "browser_take_screenshot", "browser_wait_for",
    "browser_hover", "browser_console_messages", "browser_tabs", "browser_close"]),
  "chrome-devtools": new Set(["navigate", "evaluate", "screenshot"]),
};

export function browserProbe(url) {
  let current;
  const data = { calls: 0, failures: 0, navigations: 0, actions: 0, steps: [] };
  return {
    data,
    reset() {
      current = undefined;
      if (data.calls) data.steps.push("reset");
      data.navigations = data.actions = 0;
    },
    observe({ server, tool, status, result, error, arguments: args }) {
      if (!Object.hasOwn(tools, server) || !tools[server].has(tool)) return false;
      data.calls++;
      // Playwright can open the preview directly in a new isolated tab,
      // without ever issuing browser_navigate for that first page.
      const openTab = tool === "browser_tabs" && args?.action === "new" && Boolean(args.url);
      const navigation = tool === "browser_navigate" || tool === "navigate" || openTab;
      // Only fixed, allowlisted operation names and target categories may
      // appear here. This helps distinguish a tab switch from a failed click.
      const step = navigation ? (args?.url === url ? (openTab ? "preview-tab" : "preview") :
        args?.url === "about:blank" ? "blank" : "other") :
        (current === server ? "" : "unbound-") + tool.replace(/^browser_/, "");
      if (data.steps.length < 64) data.steps.push(step);
      if (navigation || tool === "browser_close" || (tool === "browser_tabs" && args?.action !== "list")) current = undefined;
      const failed = status !== "completed" || error || !result || result.isError ||
        !Array.isArray(result.content) || result.content.some((block) =>
          block.type === "text" && /^(?:### Error|Error:|Tool call failed)/im.test(block.text));
      if (failed) {
        data.failures++;
        const message = JSON.stringify(error || result || "");
        const reason = /declin|reject|approval|permission|denied|not allowed|blocked/i.test(message) ? "denied" :
          /timeout|timed out/i.test(message) ? "timeout" : /file:\/\//i.test(message) ? "file" :
          /connection|connect|transport|closed|offline/i.test(message) ? "connection" :
          /not installed|executable|not found/i.test(message) ? "unavailable" : "other";
        (data.failureHints ??= []).push(reason);
        return true;
      }
      if (navigation && url && args?.url === url) {
        current = server;
        data.navigations++;
      } else if ((navigation && args?.url !== "about:blank") ||
          (current !== server && ["browser_click", "browser_press_key", "browser_evaluate", "evaluate"].includes(tool))) {
        data.unattributed = true;
      }
      if (current === server && (tool === "browser_click" ||
        (tool === "browser_press_key" && ["Enter", "Space", " "].includes(args?.key)))) data.actions++;
      return true;
    },
  };
}

// A matching tool name, a GET, a self-reported result or an independent
// Chrome run cannot replace trusted interactions on the final page bytes.
export function checkHostBrowser(preview, page, browser) {
  const served = preview.served.has(page);
  const widths = [360, 1280].filter((w) => preview.observations.get(page)?.has(w));
  const verified = Boolean(!browser?.unattributed && browser?.navigations && browser.actions >= 4 && served && widths.length === 2);
  return { served, widths, verified };
}
