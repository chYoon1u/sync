import { randomUUID } from 'node:crypto'
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'

async function csrf(page: Page) {
  const { csrfHeader, csrfToken, localEnabled } = await (await page.request.get('/api/auth/config')).json()
  expect(localEnabled).toBe(true)
  return { [csrfHeader]: csrfToken }
}

async function openAgenda(page: Page) {
  await page.addInitScript(() => {
    window.addEventListener('focus', (event) => event.stopImmediatePropagation())
  })
  expect((await page.request.post('/api/auth/local/a', { headers: await csrf(page) })).status()).toBe(200)
  await page.goto('/')
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  const status = page.getByTestId('agenda-sync')
  await expect(status).toHaveText('실시간')
  await expect(page.getByRole('button', { name: '새로고침' })).toBeEnabled()
  return status
}

test('소켓 재연결 시 누락된 할 일을 읽고 이후 삭제도 새로고침 없이 반영한다', async ({ page }) => {
  const sockets: WebSocketRoute[] = []
  let offline = false
  await page.routeWebSocket('**/api/ws', async (client) => {
    if (offline) return client.close({ code: 4001 })
    sockets.push(client)
    client.connectToServer()
  })
  const status = await openAgenda(page)
  await page.getByRole('button', { name: '오늘', exact: true }).click()
  const date = await page.locator('[aria-current="date"]').getAttribute('data-testid')
  const title = '재연결 확인 ' + randomUUID()
  const row = page.getByRole('dialog', { name: '날짜 상세' }).getByText(title, { exact: true })
  const headers = await csrf(page)
  offline = true
  await sockets[0].close({ code: 4001 })
  await expect(status).toHaveText('재연결 중')
  const response = await page.request.post('/api/todos', {
    headers, data: { title, dueDate: date!.slice('calendar-day-'.length) },
  })
  expect(response.status()).toBe(201)
  const { id } = await response.json()
  try {
    await expect(row).toHaveCount(0)
    offline = false
    await expect(status).toHaveText('실시간', { timeout: 10_000 })
    expect(sockets.length).toBeGreaterThan(1)
    await expect(row).toBeVisible()
  } finally {
    expect((await page.request.delete('/api/todos/' + id + '?baseVersion=1', { headers })).status()).toBe(204)
  }
  await expect(row).toHaveCount(0)
})

test('같은 계정의 열린 두 탭에 한 번의 변경이 모두 전달된다', async ({ page, context }) => {
  await openAgenda(page)
  const other = await context.newPage()
  await other.addInitScript(() => {
    window.addEventListener('focus', (event) => event.stopImmediatePropagation())
  })
  await other.goto('/')
  await expect(other.getByTestId('agenda-sync')).toHaveText('실시간')
  for (const tab of [page, other]) {
    await expect(tab.getByRole('button', { name: '새로고침' })).toBeEnabled()
    await tab.getByRole('button', { name: '오늘', exact: true }).click()
  }
  const title = '두 탭 확인 ' + randomUUID()
  const date = await page.locator('[aria-current="date"]').getAttribute('data-testid')
  const row = (tab: Page) => tab.getByRole('dialog', { name: '날짜 상세' }).getByText(title, { exact: true })
  const headers = await csrf(page)
  const response = await page.request.post('/api/todos', {
    headers, data: { title, dueDate: date!.slice('calendar-day-'.length) },
  })
  expect(response.status()).toBe(201)
  const { id } = await response.json()
  try {
    await Promise.all([expect(row(page)).toBeVisible(), expect(row(other)).toBeVisible()])
  } finally {
    expect((await page.request.delete('/api/todos/' + id + '?baseVersion=1', { headers })).status()).toBe(204)
  }
  await Promise.all([expect(row(page)).toHaveCount(0), expect(row(other)).toHaveCount(0)])
})

test('서버에서 세션을 종료하면 열린 탭의 구독과 계정 화면도 닫힌다', async ({ page }) => {
  const socket = page.waitForEvent('websocket', (ws) => new URL(ws.url()).pathname === '/api/ws')
  await openAgenda(page)
  const channel = await socket
  expect(channel.isClosed()).toBe(false)
  const closed = channel.waitForEvent('close', { timeout: 5000 })
  const response = await page.request.post('/logout', { headers: await csrf(page) })
  expect(response.status()).toBe(204)
  await closed
  await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible()
  await expect(page.getByTestId('agenda-sync')).toHaveCount(0)
})
