import { defineConfig } from '@playwright/test'
import base from './playwright.session.config'

// Run after npm run build. Keep this production worker away from the Vite dev origin.
const baseURL = 'http://127.0.0.1:4173'

export default defineConfig({
  ...base,
  testDir: './tests/offline',
  use: { ...base.use, baseURL, serviceWorkers: 'allow' },
  webServer: [[base.webServer].flat()[0]!, {
    command: 'npm run preview',
    url: baseURL,
    reuseExistingServer: false,
  }],
  reporter: [['list']],
  outputDir: './docs/report/e2e-results/offline',
})
