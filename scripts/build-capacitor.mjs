import { spawnSync } from "node:child_process";

const env = {
  ...process.env,
  VITE_CAPACITOR: "1"
};

const syncVad = spawnSync(process.execPath, ["scripts/sync-vad-assets.mjs"], {
  stdio: "inherit",
  env
});
if (syncVad.status !== 0) {
  process.exit(syncVad.status ?? 1);
}

const viteCmd = process.platform === "win32" ? "npx.cmd" : "npx";
const build = spawnSync(viteCmd, ["vite", "build"], {
  stdio: "inherit",
  env,
  shell: process.platform === "win32"
});
process.exit(build.status ?? 1);
