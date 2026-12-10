/**
 * Playwright end-to-end tests: drive the BUILT static export in a real browser
 * (IndexedDB, canvas decode, React state across steps) — the parts the Node
 * vitest suite cannot reach. Run with `npm run test:e2e` (builds `out/`, then
 * serves it with e2e/serve-out.mjs). First time on a machine:
 * `npx playwright install chromium`.
 *
 * E2E_BASE_URL=http://host:port skips the local server and tests that URL
 * instead (e.g. `npm run dev`, or another build).
 */
import { defineConfig, devices } from "@playwright/test";

const PORT = 4319;
const external = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/.results",
  timeout: 90_000,
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL: external ?? `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 1400 } },
    },
  ],
  webServer: external
    ? undefined
    : {
        command: `node e2e/serve-out.mjs out ${PORT}`,
        url: `http://127.0.0.1:${PORT}/`,
        reuseExistingServer: !process.env.CI,
      },
});
