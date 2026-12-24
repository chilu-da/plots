import { defineConfig } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const root = join(tmpdir(), 'projects-e2e-' + crypto.randomUUID())
export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.ts',
  timeout: 45000,
  workers: 1,
  reporter: 'list',
  expect: { timeout: 4500 },
  use: {
    baseURL: 'http://127.0.0.1:4392',
    locale: 'ja-JP',
    screenshot: 'only-on-failure',
    actionTimeout: 6000,
  },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', launchOptions: process.env.PLOT_TEST_CHROMIUM ? {executablePath:process.env.PLOT_TEST_CHROMIUM,args:['--no-sandbox','--disable-gpu']} : undefined, viewport: { width: 1280, height: 850 } } },
    {
      name: 'mobile',
      use: {
        browserName: 'webkit',
        hasTouch: true,
        isMobile: true,
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce',
      },
    },
  ],
  webServer: {
    command: 'node server/local.ts',
    env: { PORT: '4392', PROJECTS_DATA: join(root, 'data'), PROJECTS_BACKUPS: join(root, 'backups') },
    url: 'http://127.0.0.1:4392',
    reuseExistingServer: false,
  },
})
