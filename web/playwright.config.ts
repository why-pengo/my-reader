import { defineConfig, devices } from '@playwright/test';

// The e2e pair from the 13020 block (dotfiles ports.md): 13023 api, 13024 web.
// Separate from the dev stack's 13020/13021, so e2e runs whether or not it is up.
const API_PORT = 13023;
const WEB_PORT = 13024;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  // CI also writes the HTML report, uploaded with test-results/ (traces) when a run fails.
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'on-first-retry' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'ipad', use: { ...devices['iPad Pro 11'] } },
  ],
  webServer: [
    {
      command: `../.venv/bin/uvicorn my_reader.main:app --port ${API_PORT}`,
      url: `http://localhost:${API_PORT}/api/health`,
      env: { DATA_DIR: '../data/e2e' },
      reuseExistingServer: false,
    },
    {
      command: `npx ng serve --port ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}`,
      env: { API_URL: `http://localhost:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
