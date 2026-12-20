import { defineConfig } from '@playwright/test';

const origin = 'http://127.0.0.1:4173';
const baseURL = new URL(process.env.VITE_BASE_PATH || '/', origin).href;

export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  workers: 2,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  preserveOutput: 'failures-only',
  use: {
    baseURL,
    locale: 'ja-JP',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort' +
      (process.env.SHARK_PREVIEW_DIR ? ' --outDir "$SHARK_PREVIEW_DIR"' : ''),
    url: baseURL,
  },
});
