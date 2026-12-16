import { defineConfig } from '@playwright/test'
import session from './playwright.session.config'

export default defineConfig({
  ...session,
  testDir: './tests/performance',
  timeout: 300_000,
  retries: 0,
  use: { ...session.use, screenshot: 'off', video: 'off', trace: 'off' },
  outputDir: './test-results/agenda-performance',
  reporter: [
    ['list'],
    ['html', { outputFolder: './playwright-report/agenda-performance', open: 'never' }],
  ],
})
