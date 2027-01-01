// Whole-app tests: the real server and built app, with several players in separate browsers.
// npm run e2e builds the app first. Set PYTHON to the Python that has server/requirements.txt installed.
import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e", workers: 1, timeout: 45_000, reporter: "list",
  use: { baseURL: "http://127.0.0.1:5066", viewport: { width: 1180, height: 820 }, trace: "retain-on-failure" },
  webServer: { command: `"${process.env.PYTHON ?? "python3"}" e2e/serve.py`, url: "http://127.0.0.1:5066/api/hello", reuseExistingServer: false },
});
