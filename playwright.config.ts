import { defineConfig, devices } from "@playwright/test";

/** The interface in a real browser, on the demo, and the page of the project. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  timeout: 10_000,
  expect: { timeout: 3_000 },
  reporter: "list",
  use: { baseURL: "http://localhost:4174/", locale: "en-US", timezoneId: "UTC" },
  webServer: [
    { folder: "demo", port: 4174 },
    { folder: "page", port: 4175 },
  ].map(({ folder, port }) => ({
    command: `npx vite build ${folder} && npx vite preview ${folder} --port ${port} --strictPort`,
    url: `http://localhost:${port}/`,
    reuseExistingServer: false,
  })),
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
