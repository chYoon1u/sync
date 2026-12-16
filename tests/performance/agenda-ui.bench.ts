import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release, totalmem } from 'node:os'
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { verifyCalendar } from './monthChecks'

type Todo = { id: string; title: string; dueDate: string; completed: boolean; version: number }
type EventRow = { id: string; title: string; date: string }
type Target = { title: string } | { heading: string; dates: string[] }
type Sample = { domMs: number; displayMs: number }
const dec = '2026-12'
const jan = '2027-01'

async function agenda(page: Page): Promise<{ todos: Todo[]; events: EventRow[] }> {
  const res = await page.request.get('/api/agenda')
  expect(res.status()).toBe(200)
  return res.json()
}

// 별도 PostgreSQL 인스턴스의 새 A/B 계정에서만 준비한다. 자료 준비는 측정 구간에 포함하지 않는다.
async function seed(page: Page, account: 'a' | 'b') {
  const api = page.request
  async function csrf() {
    const { localEnabled, csrfHeader, csrfToken } = await (await api.get('/api/auth/config')).json()
    expect(localEnabled).toBe(true)
    return { [csrfHeader]: csrfToken }
  }
  const login = await api.post('/api/auth/local/' + account, { headers: await csrf() })
  expect(login.status()).toBe(200)
  const { email, id } = await login.json()
  expect(email).toBe(account + '@sync.example')
  expect(await agenda(page)).toMatchObject({ todos: [], events: [] })
  const headers = { ...await csrf(), 'X-Sync-Account': id }
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date())
  const monthDate = (i: number) => (i < 250 ? dec : jan) + '-' + String(i % 250 % 31 + 1).padStart(2, '0')
  const todos = Array.from({ length: account === 'a' ? 1000 : 500 }, (_, i) => ({
    id: randomUUID(), title: 'T' + String(i + 1).padStart(4, '0'),
    dueDate: account === 'a' ? today : monthDate(i), completed: false, priority: 'medium',
  }))
  const created = await api.post('/api/todos/batch', { headers, data: { created: todos } })
  expect(created.status()).toBe(204)
  const events: EventRow[] = []
  if (account === 'b') {
    for (let i = 0; i < 500; i++) {
      const data = { title: 'E' + String(i + 1).padStart(4, '0'), date: monthDate(i) }
      const response = await api.post('/api/events', { headers, data })
      expect(response.status()).toBe(201)
      events.push({ ...data, id: (await response.json()).id })
    }
  }
  const stored = await agenda(page)
  expect(stored.todos.map(t => t.id).sort()).toEqual(todos.map(t => t.id).sort())
  expect(stored.events.map(e => e.id).sort()).toEqual(events.map(e => e.id).sort())
  expect(stored.todos.every(t => !t.completed && t.version === 1)).toBe(true)
  await page.goto('/')
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  await expect(page.getByTestId('agenda-sync')).toHaveText('실시간', { timeout: 15_000 })
  await expect(page.getByRole('button', { name: '새로고침', exact: true })).toBeEnabled()
  await page.evaluate(() => document.fonts.ready.then(() => true))
  return { todos, events }
}

// 시작과 끝을 동일한 브라우저 시계로 잰다. Playwright의 스크롤·클릭 준비 시간은 제외한다.
async function timedClick(button: Locator, target: Target): Promise<Sample> {
  const handle = await button.evaluateHandle((element, target) => {
    const ready = () => {
      if ('title' in target) {
        const row = element.closest('li')
        const label = row?.querySelector('button[aria-label^="할 일 상세 "] p')
        return row?.querySelector('button[aria-label="완료 취소"] svg') &&
          label?.textContent === target.title && label.classList.contains('line-through')
      }
      const cells = document.querySelectorAll<HTMLButtonElement>('main button[data-testid^="calendar-day-"]')
      return document.querySelector('main h2')?.textContent === target.heading &&
        cells.length === 42 && target.dates.every((date, i) => cells[i].dataset.testid === 'calendar-day-' + date) &&
        cells[20].querySelectorAll('span[title]').length === 2
    }
    const done = new Promise<Sample>((resolve, reject) => {
      element.addEventListener('click', event => {
        const start = performance.now()
        if (!event.isTrusted || document.hidden) return reject(new Error('실제 활성 화면의 클릭이 필요합니다.'))
        const inspect = () => {
          if (performance.now() - start > 10_000) return reject(new Error('화면 반영 시간 초과'))
          if (!ready()) return requestAnimationFrame(inspect)
          const domMs = performance.now() - start
          // 다음 프레임까지 기다려 브라우저가 변경된 화면을 그릴 기회를 포함한다.
          requestAnimationFrame(() => {
            const displayMs = performance.now() - start
            if (document.hidden || !ready()) return reject(new Error('화면 반영이 유지되지 않았습니다.'))
            resolve({ domMs, displayMs })
          })
        }
        requestAnimationFrame(inspect)
      }, { capture: true, once: true })
    })
    return { done }
  }, target)
  try {
    await button.click()
    return await handle.evaluate(({ done }) => done)
  } finally {
    await handle.dispose()
  }
}

function stats(values: number[]) {
  const sorted = [...values].sort((x, y) => x - y)
  const rank = (fraction: number) => sorted[Math.ceil(fraction * sorted.length) - 1]
  return {
    count: values.length, minMs: sorted[0], meanMs: values.reduce((x, y) => x + y) / values.length,
    p50Ms: rank(0.50), p95Ms: rank(0.95), p99Ms: rank(0.99), maxMs: sorted.at(-1),
  }
}

async function report(page: Page, info: TestInfo, uc: 'UC2' | 'UC3', samples: Sample[], checks: object) {
  expect(samples).toHaveLength(100)
  const targetMs = uc === 'UC2' ? 200 : 1000
  const display = stats(samples.map(row => row.displayMs))
  const bundle = await page.locator('script[type="module"][src]').first().getAttribute('src')
  const entry = await readFile('dist/' + bundle!.replace(/^\.?\//, ''))
  const result = {
    uc, measuredAt: new Date().toISOString(), targetMs, passed: display.p95Ms <= targetMs,
    method: 'trusted click capture -> first rAF with expected DOM -> next rAF, performance.now(), nearest rank',
    environment: {
      os: [platform(), release(), arch()].join(' '), cpu: cpus()[0].model, logicalCpus: cpus().length,
      ramGiB: Math.round(totalmem() / 2 ** 30), node: process.version,
      chromium: page.context().browser()!.version(), headless: true, viewport: page.viewportSize(),
      app: 'Vite production preview', entrySha256: createHash('sha256').update(entry).digest('hex'),
      network: 'loopback, Spring Boot + isolated PostgreSQL, live WebSocket, no throttling',
      timezone: 'Asia/Seoul', workers: 1, warmupClicks: 0,
    },
    checks, display, dom: stats(samples.map(row => row.domMs)),
    overTarget: samples.filter(row => row.displayMs > targetMs).length, samples,
  }
  const path = info.outputPath(uc + '.json')
  await writeFile(path, JSON.stringify(result, null, 2) + '\n')
  console.log(uc, display, 'target', targetMs, 'passed', result.passed, path)
  expect(display.p95Ms, uc + ' 화면 지연 p95').toBeLessThanOrEqual(targetMs)
}

test('UC2 개인 할 일 1,000건 중 서로 다른 100건 완료 표시', async ({ page }, info) => {
  const { todos } = await seed(page, 'a')
  await page.getByRole('button', { name: 'Todo', exact: true }).click()
  await page.getByRole('button', { name: /All Dates/ }).click()
  const rows = page.locator('main li')
  await expect(rows).toHaveCount(1000)
  const samples = []
  const completed = new Set<string>()
  for (let i = 0; i < 100; i++) {
    const item = todos[i * 10]
    const row = rows.filter({ has: page.locator('button[aria-label="할 일 상세 ' + item.title + '"]') })
    const button = row.locator('button[aria-label="완료로 표시"]')
    await button.scrollIntoViewIfNeeded()
    const [saved, reloaded, timing] = await Promise.all([
      page.waitForResponse('**/api/todos/batch'),
      page.waitForResponse('**/api/agenda'),
      timedClick(button, { title: item.title }),
    ])
    expect(saved.status()).toBe(204)
    expect(saved.request().postDataJSON().updated).toMatchObject([{ id: item.id, completed: true, baseVersion: 1 }])
    expect(reloaded.status()).toBe(200)
    await reloaded.finished()
    samples.push({ title: item.title, ...timing })
    completed.add(item.id)
  }
  const after = await agenda(page)
  expect(after.todos).toHaveLength(1000)
  expect(after.todos.map(t => t.id).sort()).toEqual(todos.map(t => t.id).sort())
  expect(after.todos.every(t => t.completed === completed.has(t.id) &&
    t.version === (t.completed ? 2 : 1))).toBe(true)
  expect(completed.size).toBe(100)
  await expect(rows.locator('button[aria-label="완료 취소"]')).toHaveCount(100)
  await rows.first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('UC2.png') })
  await report(page, info, 'UC2', samples, {
    todos: 1000, events: 0, dueDate: todos[0].dueDate, http204: samples.length,
    completedVersion2: completed.size, unchangedVersion1: after.todos.length - completed.size,
  })
})

function monthTarget(key: string) {
  const [year, month] = key.split('-').map(Number)
  const first = new Date(Date.UTC(year, month - 1, 1))
  const dates = Array.from({ length: 42 }, (_, i) =>
    new Date(first.getTime() + (i - first.getUTCDay()) * 86_400_000).toISOString().slice(0, 10))
  return { dates, heading: year + '년 ' + month + '월' }
}

test('UC3 할 일 500건과 일정 500건을 표시한 월간 달력 100회 전환', async ({ page }, info) => {
  const { todos, events } = await seed(page, 'b')
  const next = page.locator('button[aria-label="다음 달"]')
  const prev = page.locator('button[aria-label="이전 달"]')
  const months = [monthTarget(dec), monthTarget(jan)]
  const header = page.locator('main h2')
  const [year, month] = (await header.innerText()).match(/\d+/g)!.map(Number)
  const offset = (2026 - year) * 12 + 12 - month
  for (let i = 0; i < Math.abs(offset); i++) await (offset > 0 ? next : prev).click()
  await expect(header).toHaveText(months[0].heading)
  const samples = []
  for (let i = 0; i < 100; i++) {
    const forward = i % 2 === 0
    const target = months[forward ? 1 : 0]
    const timing = await timedClick(forward ? next : prev, target)
    samples.push({ month: target.heading, ...timing })
  }
  await page.screenshot({ path: info.outputPath('UC3.png') })
  const checks = await verifyCalendar(page, todos, events)
  await report(page, info, 'UC3', samples, { ...checks, forward: 50, backward: 50 })
})
