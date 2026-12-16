// Real Chrome windows in the same temporary profile. The user grants permission in Chrome.
import { mkdir, writeFile } from 'node:fs/promises'
import { release } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'
import { observeNotifications } from './observe-notifications.mjs'

const origin = 'http://127.0.0.1:5173'
const folder = 'test-results/desktop'
const checkOnly = process.argv.includes('--check-windows')
await mkdir(folder, { recursive: true })
const context = await chromium.launchPersistentContext('', {
  channel: 'chrome', headless: checkOnly, locale: 'ko-KR', viewport: { width: 1320, height: 800 },
})
const environment = { os: process.platform, release: release(), chrome: context.browser().version(),
  origin, profile: 'temporary, shared, guest' }
const button = (page, name) => page.getByRole('button', { name, exact: true })

async function windowId(page) {
  const client = await context.newCDPSession(page)
  try {
    return (await client.send('Browser.getWindowForTarget')).windowId
  } finally {
    await client.detach()
  }
}

async function secondWindow(a) {
  const client = await context.newCDPSession(a)
  try {
    const [b] = await Promise.all([
      context.waitForEvent('page', { timeout: 10_000 }),
      client.send('Target.createTarget', { url: 'about:blank', newWindow: true }),
    ])
    expect(await windowId(a)).not.toBe(await windowId(b))
    return b
  } finally {
    await client.detach()
  }
}

async function loadTimer(page) {
  await page.goto(origin)
  await button(page, '로그인').waitFor()
  await button(page, 'Timer').click()
  await page.getByLabel('타이머 분').waitFor()
}

async function startTimer(page) {
  await page.bringToFront()
  await page.getByLabel('타이머 분').fill('1')
  await button(page, '시작').click()
  const endsAt = await page.evaluate(() => JSON.parse(localStorage.getItem('timer-store')).state.endsAt)
  expect(endsAt).toBeGreaterThan(Date.now())
  console.log('ENDS', new Date(endsAt).toISOString())
  if (await page.evaluate(() => Notification.permission === 'default')) {
    console.log('WAITING_FOR_PERMISSION')
    await page.waitForFunction(() => Notification.permission !== 'default', null, { timeout: 52_000 })
  }
  expect(await page.evaluate(() => Notification.permission)).toBe('granted')
  console.log('PERMISSION granted')
  return endsAt
}

async function snapshot(page) {
  return {
    windowId: await windowId(page),
    runningUI: await button(page, '일시정지').isVisible(),
    ...await page.evaluate(() => ({
      sharedEnd: JSON.parse(localStorage.getItem('timer-store'))?.state.endsAt,
      webLocks: !!navigator.locks,
      permission: Notification.permission,
    })),
  }
}

async function counts(page) {
  const events = await page.evaluate(() => window.syncObservation)
  return {
    focusCount: await page.evaluate(() => window.syncFocusCount),
    notice: await page.getByTestId('timer-completion').isVisible(),
    created: events.filter(e => e.type === 'created' && e.matches).length,
    shown: events.filter(e => e.type === 'show' && e.matches && e.trusted).length,
    errors: events.filter(e => e.type === 'error').length,
    events,
  }
}

async function run(a, mode) {
  console.log('CASE', mode, new Date().toISOString())
  await loadTimer(a)
  let b
  if (mode !== 'new-window') {
    b = await secondWindow(a)
    await loadTimer(b)
    expect(await button(b, '일시정지').isVisible()).toBe(false)
  }
  const initialPermission = await a.evaluate(() => Notification.permission)
  const endsAt = await startTimer(a)
  if (mode === 'new-window') {
    b = await secondWindow(a)
    await loadTimer(b)
  } else if (mode === 'reload') {
    await b.reload()
    await button(b, 'Timer').click()
  }
  await b.bringToFront()
  await delay(1500)
  const [A, B] = await Promise.all([snapshot(a), snapshot(b)])
  expect(A.windowId).not.toBe(B.windowId)
  expect(A.sharedEnd).toBe(endsAt)
  expect(B.sharedEnd).toBe(endsAt)
  expect(A.runningUI).toBe(true)
  expect(A.permission).toBe('granted')
  expect(B.permission).toBe('granted')
  console.log('RUNNING', A.runningUI, B.runningUI, 'SEPARATE_WINDOWS', A.windowId !== B.windowId)
  await delay(Math.max(0, endsAt + 8000 - Date.now()))
  const atFinish = { A: await counts(a), B: await counts(b) }
  console.log('SHOW', mode, atFinish.A.shown, atFinish.B.shown)
  if (mode !== 'preopened') {
    for (const [label, page] of [['A', a], ['B', b]]) {
      await page.screenshot({ path: folder + '/timer-' + mode + '-' + label + '.png' })
    }
  }
  await a.bringToFront()
  await delay(500)
  await b.bringToFront()
  await delay(2000)
  const afterFocus = { A: await counts(a), B: await counts(b) }
  await b.reload()
  await button(b, '로그인').waitFor()
  await delay(3000)
  const afterReload = { A: await counts(a), B: await counts(b) }
  const totalShown = afterReload.A.shown + afterFocus.B.shown + afterReload.B.shown
  const totalCreated = afterReload.A.created + afterFocus.B.created + afterReload.B.created
  const history = await a.evaluate(async () => {
    const dbs = await indexedDB.databases()
    return {
      database: dbs.some(db => db.name === 'sync-timer-notifications'),
      localFallback: localStorage.getItem('timer-store:notifications') !== null,
    }
  })
  const bothRunning = mode !== 'preopened'
  const passed = totalCreated === 1 && totalShown === 1
    && atFinish.A.created + atFinish.B.created === 1 && atFinish.A.shown + atFinish.B.shown === 1
    && B.runningUI === bothRunning && atFinish.A.notice && atFinish.B.notice === bothRunning
    && !afterReload.B.notice && !afterFocus.B.errors && !afterReload.A.errors && !afterReload.B.errors
  const result = {
    environment, mode, initialPermission, endsAt, startedAt: new Date(endsAt - 60_000).toISOString(),
    beforeFinish: { A, B }, atFinish, afterFocus, afterReload, totalShown,
    history, totalCreated, duplicate: totalShown > 1 || totalCreated > 1, passed, completedAt: new Date().toISOString(),
    osDisplay: 'Requires separate observation in Windows',
  }
  await writeFile(folder + '/timer-' + mode + '.json', JSON.stringify(result, null, 2) + '\n')
  console.log('RESULT', mode, { totalCreated, totalShown, passed, duplicate: result.duplicate,
    afterReloadB: afterReload.B.shown, noticeA: atFinish.A.notice, noticeB: atFinish.B.notice })
  await b.close()
  return result
}

try {
  await context.addInitScript(observeNotifications)
  const a = context.pages()[0] ?? await context.newPage()
  if (checkOnly) {
    await loadTimer(a)
    const b = await secondWindow(a)
    await loadTimer(b)
    console.log('WINDOWS', await windowId(a), await windowId(b), await counts(a), await counts(b))
  } else {
    const results = []
    for (const mode of ['preopened', 'new-window', 'reload']) results.push(await run(a, mode))
    console.log('COMPLETE', results.map(r => [r.mode, r.totalShown]))
    if (results.some(r => !r.passed)) process.exitCode = 1
    await delay(15_000)
  }
} finally {
  await context.close()
}
