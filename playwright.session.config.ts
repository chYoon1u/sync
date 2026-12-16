import { defineConfig } from '@playwright/test'
import base from './playwright.config'

// The frontend smoke suite can still run without Java. These tests need both processes.
export default defineConfig({
  ...base,
  testDir: './tests/integration',
  workers: 1,
  use: { ...base.use, actionTimeout: 8000 },
  webServer: [
    {
      cwd: './server',
      command: process.platform === 'win32' ? 'gradlew.bat bootLocal' : 'sh gradlew bootLocal',
      url: 'http://127.0.0.1:8080/api/auth/config',
      reuseExistingServer: true,
      timeout: 180_000,
    },
    ...[base.webServer].flat().filter((item) => item !== undefined),
  ],
})
