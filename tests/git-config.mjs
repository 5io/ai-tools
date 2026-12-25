import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Git for Windows rejects Node's null device as a configuration file.
// Keep a real, empty file in the caller's disposable directory instead.
export function isolatedGitConfig(directory) {
  const file = resolve(directory, "global.gitconfig");
  writeFileSync(file, "", { flag: "wx" });
  return { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: file };
}
