import { defineConfig } from '@playwright/test'
import base from './playwright.config'

const baseURL = 'http://127.0.0.1:5173'
export default defineConfig({
  ...base,
  testDir: './tests/performance',
  testMatch: '**/agenda-ui.bench.ts',
  timeout: 300_000,
  retries: 0,
  workers: 1,
  reporter: 'list',
  outputDir: './test-results/agenda-ui',
  use: {
    ...base.use, baseURL, timezoneId: 'Asia/Seoul', locale: 'ko-KR',
    screenshot: 'off', video: 'off', trace: 'off',
  },
  // Never seed a running developer server or measure Vite's development build.
  webServer: [{
    cwd: './server',
    command: process.platform === 'win32' ? 'gradlew.bat bootPerformance' : 'sh gradlew bootPerformance',
    url: 'http://127.0.0.1:8080/api/auth/config',
    reuseExistingServer: false,
    timeout: 180_000,
  }, {
    command: 'npm run preview -- --port 5173 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
  }],
})
