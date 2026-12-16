import { randomInt, randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

test.use({ timezoneId: 'Asia/Seoul' })

type SavedTodo = { id: string; title: string; dueDate?: string; version: number }

async function csrf(api: APIRequestContext) {
  const { localEnabled, csrfHeader, csrfToken } = await (await api.get('/api/auth/config')).json()
  expect(localEnabled, 'bootLocal 시험 계정이 필요합니다.').toBe(true)
  return { [csrfHeader]: csrfToken }
}

async function agenda(api: APIRequestContext): Promise<{ todos: SavedTodo[]; events: { date: string }[] }> {
  const response = await api.get('/api/agenda')
  expect(response.status()).toBe(200)
  return response.json()
}

test('오프라인 자동 이월을 재연결하면 서버에서 하루와 버전 하나만 증가한다', async ({ page }) => {
  await verifyRollover(page, 'before')
})

test('마감 뒤 오늘로 등록한 할 일을 복원하고 자정에 오프라인으로 한 번만 이월한다', async ({ page }) => {
  await verifyRollover(page, 'after')
})

async function verifyRollover(page: Page, registration: 'before' | 'after') {
  const late = registration === 'after'
  const context = page.context()
  const api = context.request
  const login = await api.post('/api/auth/local/a', { headers: await csrf(api) })
  expect(login.status()).toBe(200)
  expect((await (await api.get('/api/me')).json()).email).toBe('a@sync.example')

  // 원래 날짜와 이월할 날짜가 모두 비어 있는 구간에서만 시험한다.
  const { todos, events } = await agenda(api)
  const occupied = new Set([...todos.map(item => item.dueDate), ...events.map(item => item.date)])
  const date = (day: number) => `2098-11-${day}`
  const available = Array.from({ length: 20 }, (_, i) => 10 + i)
    .filter(day => !occupied.has(date(day)) && !occupied.has(date(day + 1)))
  expect(available.length, '시험에 필요한 빈 날짜 이틀이 없습니다.').toBeGreaterThan(0)
  const day = available[randomInt(available.length)]
  const dueDate = date(day)
  const nextDate = date(day + 1)
  const title = '자동 이월 확인 ' + randomUUID()
  let id: string | undefined
  const read = async () => (await agenda(api)).todos.find(item => item.id === id)

  try {
    // 시험 계정에 다른 할 일이 추가되더라도 이 테스트의 한 건 이외에는 전송하지 않는다.
    let writes = 0
    await page.route('**/api/todos/batch', route => {
      const { created, updated, deleted, order } = route.request().postDataJSON()
      if (!id && created.length === 1 && created[0].title === title && created[0].dueDate === dueDate &&
          !created[0].calendarId && !updated.length && !deleted.length && !order) {
        id = created[0].id
        return route.continue()
      }
      if (!id || created.length || deleted.length || order || updated.length !== 1 || updated[0].id !== id) {
        return route.fulfill({ status: 409, json: { message: '시험 범위 외의 변경입니다.' } })
      }
      writes++
      return route.continue()
    })
    await page.clock.install({ time: new Date(`${dueDate}T22:58:00+09:00`) })
    await page.clock.pauseAt(new Date(`${dueDate}T22:59:00+09:00`))
    await page.goto('/')
    await page.getByRole('button', { name: 'Todo', exact: true }).click()
    const row = page.getByRole('listitem').filter({ hasText: title })
    const settings = page.getByRole('button', { name: '설정', exact: true })
    await settings.click()
    await page.getByRole('switch', { name: '할 일 자동 이월' }).click()
    await page.getByLabel('자동 이월 시각').fill('23:00')
    await page.getByRole('button', { name: '이월 설정 저장' }).click()
    await settings.click()

    if (late) await page.clock.fastForward(11 * 60_000)
    const dateInput = page.getByLabel('시작 날짜', { exact: true })
    await expect(dateInput).toHaveValue(late ? nextDate : dueDate)
    if (late) await dateInput.fill(dueDate)
    await page.getByPlaceholder('할 일을 입력하세요').fill(title)
    const created = page.waitForResponse(response => response.url().endsWith('/api/todos/batch'))
    await page.getByRole('button', { name: '투두 추가', exact: true }).click()
    expect((await created).status()).toBe(204)
    const version = 1
    expect(await read()).toMatchObject({ title, dueDate, version })
    if (late) await page.reload()
    await expect(row).toContainText(`11월 ${day}일`)

    await context.setOffline(true)
    const notice = page.getByRole('alert')
    await expect(notice).toContainText('오프라인')
    await page.clock.fastForward(late ? 50 * 60_000 : 61_000)
    await expect(notice).toContainText('동기화 대기 1건')
    if (late) await expect(row).toContainText(`11월 ${day + 1}일`)
    else await expect(row).toHaveCount(0)
    expect(writes).toBe(0)
    expect(await read()).toMatchObject({ dueDate, version })

    const saved = page.waitForResponse(response => response.url().endsWith('/api/todos/batch'))
    await context.setOffline(false)
    expect((await saved).status()).toBe(204)
    await expect(notice).toBeHidden()
    const expected = { title, dueDate: nextDate, version: version + 1 }
    expect(await read()).toMatchObject(expected)
    await page.reload()
    await page.getByRole('button', { name: /All Dates/ }).click()
    await page.clock.fastForward(61_000)
    await expect(row).toContainText(`11월 ${day + 1}일`)
    expect(await read()).toMatchObject(expected)
    expect(writes).toBe(1)
  } finally {
    await page.close()
    await context.setOffline(false)
    const current = id ? await read() : undefined
    if (current?.title === title) {
      const removed = await api.delete(`/api/todos/${id}?baseVersion=${current.version}`, {
        headers: await csrf(api),
      })
      expect(removed.status()).toBe(204)
    }
  }
}
