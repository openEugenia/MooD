import { defineConfig, devices } from "@playwright/test";

/** The interface in a real browser, on the demo. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  timeout: 10_000,
  expect: { timeout: 3_000 },
  reporter: "list",
  use: { baseURL: "http://localhost:4174/", locale: "en-US", timezoneId: "UTC" },
  webServer: {
    command: "npx vite build demo && npx vite preview demo --port 4174 --strictPort",
    url: "http://localhost:4174/",
    reuseExistingServer: false,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
