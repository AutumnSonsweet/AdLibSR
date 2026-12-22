import { defineConfig, devices } from '@playwright/test';

// One port per run, chosen here and inherited by the worker processes through the environment.
process.env.ADLIBSR_E2E_PORT ??= String(42_000 + Math.floor(Math.random() * 8_000));
const port = Number(process.env.ADLIBSR_E2E_PORT);

/**
 * Browser tests run against the built page, so the content policy applies. They keep the graphics
 * chip busy: one worker, and best one browser engine per run, e.g.
 * `npx playwright test --project=chromium`.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results/e2e',
  workers: 1,
  fullyParallel: true,
  // Without a graphics chip, on the machines of GitHub, everything takes several times as long.
  timeout: process.env.CI ? 360_000 : 120_000,
  expect: { timeout: process.env.CI ? 90_000 : 30_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}/`,
    acceptDownloads: true,
    locale: 'zh-CN',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run build && npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
