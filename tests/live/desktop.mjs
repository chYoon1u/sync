// Real Windows browser, clock, Spring server and Notification implementation.
// The person at the keyboard decides whether to allow notifications in the temporary profile.
import { mkdir, writeFile } from 'node:fs/promises'
import { release } from 'node:os'
import { chromium, expect } from '@playwright/test'
import { observeNotifications } from './observe-notifications.mjs'

const origin = 'http://127.0.0.1:5173'
const folder = 'test-results/desktop'
const channel = process.env.SYNC_TEST_BROWSER === 'msedge' ? 'msedge' : 'chrome'
const authOnly = process.argv.includes('--auth-only')
await mkdir(folder, { recursive: true })
const context = await chromium.launchPersistentContext('', {
  channel, headless: authOnly, viewport: { width: 1320, height: 800 }, locale: 'ko-KR',
})
const page = context.pages()[0] ?? await context.newPage()
const environment = { os: process.platform, release: release(), channel, version: context.browser()?.version() }

async function record(name, data) {
  const result = { timestamp: new Date().toISOString(), environment, ...data }
  await writeFile(folder + '/' + name + '.json', JSON.stringify(result, null, 2) + '\n')
  console.log(name, JSON.stringify(result))
}

// Only record public status fields. Do not follow redirects to an identity provider.
async function googleReadiness() {
  const api = context.request
  const config = await api.get(origin + '/api/auth/config')
  expect(config.status()).toBe(200)
  const { googleEnabled, localEnabled } = await config.json()
  const before = await api.get(origin + '/api/me')
  expect(before.status()).toBe(401)
  await page.goto(origin)
  const menu = page.getByRole('button', { name: '로그인', exact: true })
  await menu.click()
  if (googleEnabled) {
    await expect(page.getByRole('link', { name: 'Google로 로그인' })).toBeVisible()
  } else {
    await expect(page.getByText('서버에 Google 로그인이 설정되지 않았습니다.')).toBeVisible()
  }
  const start = await api.get(origin + '/oauth2/authorization/google', { maxRedirects: 0 })
  const redirect = start.headers().location ? new URL(start.headers().location, origin) : undefined
  const googleRedirect = redirect?.origin === 'https://accounts.google.com'
  const matchesCallback = redirect?.searchParams.get('redirect_uri') === origin + '/login/oauth2/code/google'
  await page.screenshot({ path: folder + '/google-readiness.png' })
  await record('google-readiness', {
    configStatus: config.status(), googleEnabled, localEnabled, meStatus: before.status(),
    loginLinkVisible: await page.getByRole('link', { name: 'Google로 로그인' }).isVisible(),
    startStatus: start.status(), googleRedirect, matchesCallback, authenticated: false,
  })
  await menu.click()
}

async function timer() {
  await page.getByRole('button', { name: 'Timer', exact: true }).click()
  await page.getByLabel('타이머 분').fill('1')
  const before = await page.evaluate(observeNotifications)
  const start = page.getByRole('button', { name: '시작', exact: true })
  await start.evaluate(button => button.addEventListener('click', () => {
    window.syncStarted = Date.now()
  }, { capture: true, once: true }))
  await start.click()
  console.log('TIMER_STARTED', before)
  // A permission dialog may be open. Do not click through it.
  if (before === 'default') {
    await page.waitForFunction(() => Notification.permission !== 'default', null, { timeout: 52_000 })
      .catch(error => { if (error.name !== 'TimeoutError') throw error })
  }
  const permission = await page.evaluate(() => window.Notification?.permission ?? 'unsupported')
  console.log('PERMISSION', permission)
  if (permission !== 'default') await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  const notice = page.getByTestId('timer-completion')
  await expect(notice).toHaveText('1분 타이머 완료', { timeout: 80_000 })
  const measured = await page.evaluate(() => ({
    elapsedMs: Date.now() - window.syncStarted,
    onCalendar: !!document.querySelector('[data-testid^="calendar-day-"]'),
  }))
  await page.screenshot({ path: folder + '/timer-completion.png' })
  console.log('TIMER_FINISHED', measured)
  // Allow native OS delivery and observation of any close/error event.
  await page.waitForTimeout(12_000)
  const observation = await page.evaluate(() => ({
    atEnd: window.Notification?.permission ?? 'unsupported', events: window.syncObservation ?? [],
  }))
  await record('timer-completion', {
    initialPermission: before, permission, ...measured, appNotice: await notice.isVisible(),
    ...observation, osDisplay: 'requires independent Windows observation',
  })
}

try {
  await googleReadiness()
  if (!authOnly) await timer()
} finally {
  await context.close()
}
