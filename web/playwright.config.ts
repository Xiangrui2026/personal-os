import { defineConfig } from "@playwright/test";
import { mkdirSync, cpSync } from "node:fs";
import { resolve } from "node:path";
const cwd = resolve("../.test/browser");
mkdirSync(cwd + "/target", { recursive: true });
cpSync("dist", cwd + "/web/dist", { recursive: true });
const bin =
  resolve("../target/debug/personal-os") +
  (process.platform === "win32" ? ".exe" : "");
export default defineConfig({
  testDir: "tests",
  workers: 1,
  timeout: 45000,
  reporter: "line",
  use: {
    baseURL: "http://127.0.0.1:8065",
    channel: process.platform === "win32" ? "chrome" : undefined,
    viewport: { width: 1440, height: 960 },
  },
  webServer: {
    env: { TEST_SCHEMA: "test_browser_" + Date.now() },
    command: '"' + bin + '" --demo',
    cwd,
    url: "http://127.0.0.1:8065/healthz",
    reuseExistingServer: false,
  },
});
