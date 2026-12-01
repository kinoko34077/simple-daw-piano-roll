import { defineConfig } from '@playwright/test';
const external = process.env.TEST_URL;
export default defineConfig({
  testDir: './tests',
  timeout: 30000,
  workers: 1,
  use: { baseURL: external || 'http://127.0.0.1:4173/', channel: process.env.TEST_BROWSER || 'chrome', headless: true },
  webServer: external ? undefined : { command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort', url: 'http://127.0.0.1:4173/', reuseExistingServer: false },
});
