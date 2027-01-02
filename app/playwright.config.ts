// Whole-app tests: the real server and built app, with several players in separate browsers.
// npm run e2e builds the app first. Set PYTHON to the Python that has server/requirements.txt installed.
// Each test runs as a computer, as an Android tablet (Chrome) and as an iPad (WebKit, which Safari is built on):
//   npm run e2e -- --project=ipad
import { defineConfig, devices } from "@playwright/test";
const landscape = { viewport: { width: 1180, height: 820 } };
export default defineConfig({
  testDir: "e2e", workers: 1, timeout: 60_000, reporter: "list",
  use: { baseURL: "http://127.0.0.1:5066", trace: "retain-on-failure" },
  projects: [
    { name: "computer", use: { ...devices["Desktop Chrome"], ...landscape } },
    { name: "android", use: { ...devices["Galaxy Tab S9 landscape"], ...landscape } },
    { name: "ipad", use: { ...devices["iPad Pro 11 landscape"], ...landscape } },
  ],
  webServer: { command: `"${process.env.PYTHON ?? "python3"}" e2e/serve.py`, url: "http://127.0.0.1:5066/api/hello", reuseExistingServer: false },
});
