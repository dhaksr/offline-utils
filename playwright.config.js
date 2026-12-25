import { defineConfig, devices } from '@playwright/test';

const PORT = 4174;
export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.js',
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60000,
  expect: { timeout: 15000 },
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${PORT}/offline-utils/`, trace: 'retain-on-failure' },
  webServer: { command: 'node tests/server.js', url: `http://localhost:${PORT}/offline-utils/`, reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'chrome-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'android-phone', use: { ...devices['Pixel 7'] } },
    { name: 'android-landscape', use: { ...devices['Pixel 7 landscape'] } },
    { name: 'safari-mac', use: { ...devices['Desktop Safari'] } },
    { name: 'iphone', use: { ...devices['iPhone 15'] } },
    { name: 'iphone-se', use: { ...devices['iPhone SE'] } },
    { name: 'iphone-landscape', use: { ...devices['iPhone 15 landscape'] } },
    { name: 'ipad', use: { ...devices['iPad (gen 7)'] } },
    { name: 'firefox-desktop', use: { ...devices['Desktop Firefox'] } }
  ]
});
