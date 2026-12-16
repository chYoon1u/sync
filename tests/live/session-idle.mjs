// Live test against bootLocal and Vite preview. Requires about 32 real minutes.
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { release } from 'node:os'
import { chromium, request } from '@playwright/test'

const origin = 'http://127.0.0.1:5173'
const folder = 'test-results/desktop'
const now = () => new Date().toISOString()
const noRedirect = { maxRedirects: 0, timeout: 10_000 }
const environment = { platform: process.platform, release: release(), origin, login: 'local' }
await mkdir(folder, { recursive: true })

async function record(name, result) {
  const data = JSON.stringify({ environment, recordedAt: now(), ...result }, null, 2)
  await writeFile(folder + '/' + name + '.json', data + '\n')
  console.log(name, data)
  if (!result.passed) process.exitCode = 1
}

async function csrf(api) {
  const config = await api.get(origin + '/api/auth/config', noRedirect)
  const { localEnabled, csrfHeader, csrfToken } = await config.json()
  if (!localEnabled || !csrfToken) throw new Error('Start bootLocal first')
  return { [csrfHeader]: csrfToken }
}

async function login(api, account) {
  const headers = await csrf(api)
  const response = await api.post(origin + '/api/auth/local/' + account, { ...noRedirect, headers })
  if (response.status() !== 200) throw new Error('Local login failed')
}

async function cookie(api) {
  return (await api.storageState()).cookies.find(c => c.name === 'SYNCSESSION')?.value
}

async function status(api, path) {
  const res = await api.get(origin + '/api/' + path, noRedirect)
  const code = res.status()
  await res.dispose()
  return code
}

async function until(start, duration) {
  while (performance.now() - start < duration) await delay(duration - (performance.now() - start))
}

async function probe(api, account, renew) {
  await login(api, account)
  const initial = { me: await status(api, 'me'), agenda: await status(api, 'agenda') }
  const start = performance.now()
  const t0 = now()
  const original = await cookie(api)
  if (!original || initial.me !== 200 || initial.agenda !== 200) throw new Error('No authenticated session')
  const name = renew ? 'idle-control' : 'idle-uninterrupted'
  console.log('START', name, t0)
  const sample = async () => {
    const sameCookie = original === await cookie(api)
    const elapsedMs = Math.floor(performance.now() - start)
    return { sameCookie, elapsedMs, at: now(), me: await status(api, 'me') }
  }
  let before
  if (renew) {
    await until(start, 1_790_000)
    before = await sample()
    console.log('CONTROL', before)
  }
  await until(start, 1_810_000)
  const after = { ...await sample(), agenda: await status(api, 'agenda') }
  const expected = renew ? 200 : 401
  const passed = (!renew || (before.sameCookie && before.elapsedMs < 1_800_000 && before.me === 200))
    && after.elapsedMs >= 1_800_000 && after.sameCookie && after.me === expected && after.agenda === expected
  await record(name, { t0, initial, before, after, passed })
  if (after.me === 200) await api.post(origin + '/logout', { ...noRedirect, headers: await csrf(api) })
  return original
}

async function httpTrial() {
  const a = await request.newContext()
  const b = await request.newContext()
  try {
    const [idle, control] = await Promise.all([probe(a, 'a', false), probe(b, 'b', true)])
    await record('idle-isolation', { distinctSessions: idle !== control, passed: idle !== control })
  } finally {
    await Promise.all([a.dispose(), b.dispose()])
  }
}

async function browserTrial() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1320, height: 800 } })
    await login(page.request, 'a')
    const http = []
    const sockets = []
    page.on('request', req => {
      const { origin: host, pathname } = new URL(req.url())
      if (host !== origin || !pathname.startsWith('/api/')) return
      const path = ['/api/me', '/api/agenda', '/api/auth/config'].includes(pathname) ? pathname : 'other'
      const entry = { at: now(), method: req.method(), path }
      http.push(entry)
      void req.response().then(r => { entry.status = r?.status() ?? 0 }).catch(() => { entry.status = 0 })
    })
    page.on('websocket', ws => {
      const socket = { openedAt: now(), sentHeartbeats: 0, receivedHeartbeats: 0 }
      sockets.push(socket)
      ws.on('framesent', e => { if (String(e.payload).trim() === '') socket.sentHeartbeats++ })
      ws.on('framereceived', e => { if (String(e.payload).trim() === '') socket.receivedHeartbeats++ })
      ws.on('close', () => { socket.closedAt = now() })
    })
    await page.goto(origin)
    await page.getByRole('button', { name: 'Calendar', exact: true }).click()
    await page.getByTestId('agenda-sync').filter({ hasText: '실시간' }).waitFor({ timeout: 10_000 })
    await delay(2000)
    const start = performance.now()
    const t0 = now()
    const count = http.length
    console.log('START browser', t0, http, sockets)
    const alert = page.getByText('세션이 만료되었습니다. 다시 로그인해 주세요.', { exact: true })
    const automatic = await alert.waitFor({ timeout: 1_880_000 }).then(() => true, e => {
      if (e.name !== 'TimeoutError') throw e
      return false
    })
    const observedAt = now()
    const elapsedMs = Math.floor(performance.now() - start)
    const loginVisible = await page.getByRole('button', { name: '로그인', exact: true }).isVisible()
    const liveVisible = await page.getByTestId('agenda-sync').isVisible()
    const explicitCheck = await status(page.request, 'me')
    const passed = automatic && loginVisible && !liveVisible && explicitCheck === 401
      && http.slice(count).some(e => e.status === 401) && !!sockets[0]?.closedAt
      && elapsedMs >= 1_797_000 && !http.slice(count).some(e => e.status === 200 && e.path === '/api/me')
    await record('idle-browser', { chrome: browser.version(), t0, initialRequests: count, http, sockets,
      automatic, observedAt, elapsedMs, loginVisible, liveVisible, explicitCheck, passed })
  } finally {
    await browser.close()
  }
}

const progress = setInterval(() => console.log('Waiting locally', now()), 120_000)
const results = await Promise.allSettled([httpTrial(), browserTrial()])
clearInterval(progress)
for (const [i, trial] of results.entries()) {
  if (trial.status === 'rejected') {
    console.error(i === 0 ? 'HTTP' : 'Chrome', trial.reason.name, 'trial failed')
    process.exitCode = 1
  }
}
