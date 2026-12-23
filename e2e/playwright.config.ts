import { defineConfig } from '@playwright/test';
import { BASE_URL, WEB_PORT } from './ports';

export default defineConfig({
  testDir: './tests',
  outputDir: `./.results/${WEB_PORT}`,
  snapshotPathTemplate: '{testDir}/{testFileName}-snapshots/{arg}{ext}',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 3,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: BASE_URL,
    browserName: 'chromium',
    serviceWorkers: 'block',
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: 'phone-320', use: { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: 'npx tsx serve.ts',
    url: BASE_URL,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI && !!process.env.E2E_REUSE,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
