import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  timeout: 20000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.TEST_URL || "http://localhost:8010",
    viewport: { width: 375, height: 812 },
    launchOptions: {
      channel: process.platform === "win32" ? "chrome" : undefined,
    },
    screenshot: "only-on-failure",
  },
});
