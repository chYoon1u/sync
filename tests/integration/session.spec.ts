import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

async function login(page: Page, id: 'A' | 'B') {
  await page.getByRole('button', { name: '로그인', exact: true }).click()
  await page.getByRole('button', { name: `시험 계정 ${id}` }).click()
  await expect(page.getByRole('button', { name: '계정 메뉴' })).toHaveText(`시험 계정 ${id}`)
  const me = await page.request.get('/api/me')
  expect(me.status()).toBe(200)
  const user = await me.json()
  expect(user.email).toBe(`${id.toLowerCase()}@sync.example`)
  return user.id
}

async function logout(page: Page) {
  const session = (await page.context().cookies()).find((cookie) => cookie.name === 'SYNCSESSION')
  expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax' })
  await page.getByRole('button', { name: '계정 메뉴' }).click()
  await page.getByRole('button', { name: '로그아웃' }).click()
  await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible()
  expect((await page.request.get('/api/me')).status()).toBe(401)
  // Replay the pre-logout cookie to verify the server also invalidated the session.
  const previous = await page.request.get('/api/me', { headers: { Cookie: `SYNCSESSION=${session?.value}` } })
  expect(previous.status()).toBe(401)
  expect(await previous.text()).toBe('')
}

async function saveTodo(page: Page, action: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/todos/batch') && r.request().method() === 'POST'),
    action(),
  ])
  expect(response.status()).toBe(204)
  await expect(page.getByText('동기화 중…', { exact: true })).toBeHidden()
}

async function createTodo(page: Page, title: string) {
  const input = page.getByPlaceholder('할 일을 입력하세요')
  await input.fill(title)
  await saveTodo(page, () => input.press('Enter'))
  await expect(page.getByText(title, { exact: true })).toBeVisible()
}

// The browser may have switched to B or logged out before a failed assertion.
async function cleanupAccountA(api: APIRequestContext, ...titles: string[]) {
  async function csrf() {
    const { csrfHeader, csrfToken } = await (await api.get('/api/auth/config')).json()
    return { [csrfHeader]: csrfToken }
  }
  expect((await api.post('/api/auth/local/a', { headers: await csrf() })).status()).toBe(200)
  const { todos } = await (await api.get('/api/agenda')).json()
  for (const item of todos) {
    if (titles.includes(item.title)) {
      expect((await api.delete(`/api/todos/${item.id}?baseVersion=${item.version}`, { headers: await csrf() })).status()).toBe(204)
    }
  }
}

test.beforeEach(async ({ page }) => {
  const config = await page.request.get('/api/auth/config')
  expect(config.ok(), '서버와 Vite 프록시 연결을 확인하세요.').toBeTruthy()
  expect((await config.json()).localEnabled, '시험 계정은 bootLocal에서 사용할 수 있습니다.').toBe(true)
  await page.goto('/')
})

test('세션이 사라진 뒤 다시 창을 열면 개인 작업 공간이 닫힌다', async ({ page, context }) => {
  await login(page, 'A')
  await context.clearCookies()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('alert')).toContainText('세션이 만료되었습니다')
  await expect(page.getByRole('button', { name: '계정 메뉴' })).toHaveCount(0)
  expect((await page.request.get('/api/me')).status()).toBe(401)
})

test('두 브라우저의 세션이 독립적이고 재로그인 시 같은 계정을 사용한다', async ({ page, browser }, info) => {
  const second = await browser.newContext({ baseURL: new URL(page.url()).origin })
  try {
    const other = await second.newPage()
    await other.goto('/')
    const a = await login(page, 'A')
    const b = await login(other, 'B')
    expect(a).not.toBe(b)
    await page.reload()
    await expect(page.getByRole('button', { name: '계정 메뉴' })).toHaveText('시험 계정 A')
    await page.getByRole('button', { name: '계정 메뉴' }).click()
    await expect(page.getByText('a@sync.example')).toBeVisible()
    await info.attach('계정 메뉴', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Escape')
    await logout(page)
    expect((await (await other.request.get('/api/me')).json()).id).toBe(b)
    expect(await login(page, 'A')).toBe(a)
  } finally {
    await second.close()
  }
})

test('게스트의 할 일을 자동 이전하지 않고 다른 탭에도 로그아웃이 반영된다', async ({ page, context, request }) => {
  const tag = randomUUID()
  const guestTitle = '게스트 과제 ' + tag
  const title = 'A의 과제 ' + tag
  await page.getByRole('button', { name: 'Todo', exact: true }).click()
  const input = page.getByPlaceholder('할 일을 입력하세요')
  const guest = page.getByText(guestTitle, { exact: true })
  await input.fill(guestTitle)
  await input.press('Enter')
  await expect(guest).toBeVisible()
  try {
    await login(page, 'A')
    await createTodo(page, title)
    await expect(guest).toHaveCount(0)
    const tab = await context.newPage()
    await tab.goto('/')
    await expect(tab.getByText(title, { exact: true })).toBeVisible()
    await expect(tab.getByText(guestTitle, { exact: true })).toHaveCount(0)
    await logout(page)
    await expect(tab.getByText(guestTitle, { exact: true })).toBeVisible()
    await expect(tab.getByText(title, { exact: true })).toHaveCount(0)
    await login(page, 'B')
    await expect(input).toBeVisible()
    await expect(guest).toHaveCount(0)
    await expect(page.getByText(title, { exact: true })).toHaveCount(0)
    await logout(page)
    await expect(guest).toBeVisible()
  } finally {
    await cleanupAccountA(request, title, guestTitle)
  }
})

test('할 일 저장 중 연결이 끊겨도 변경을 유지하고 재시도하면 한 건만 저장한다', async ({ page, request, context }) => {
  const title = '저장 재시도 ' + randomUUID()
  try {
    await login(page, 'A')
    await page.getByRole('button', { name: 'Todo', exact: true }).click()
    const input = page.getByPlaceholder('할 일을 입력하세요')
    await input.fill(title)
    await context.setOffline(true)
    await input.press('Enter')
    const notice = page.getByRole('alert')
    await expect(notice).toContainText('동기화 대기 1건')
    const failed = page.waitForEvent('requestfailed', (req) => req.url().endsWith('/api/me'))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await failed
    await expect(page.getByText(title, { exact: true })).toBeVisible()
    await saveTodo(page, () => context.setOffline(false))
    await expect(notice).toBeHidden()
    await page.reload()
    await expect(page.getByText(title, { exact: true })).toHaveCount(1)
  } finally {
    await context.setOffline(false)
    await cleanupAccountA(request, title)
  }
})

test('개인 할 일을 다른 브라우저의 같은 계정에서 수정·완료·삭제하고 B에게는 숨긴다', async ({
  page, browser, request, baseURL,
}) => {
  const title = '브라우저 간 확인 ' + randomUUID()
  const edited = title + ' 수정'
  const second = await browser.newContext({ baseURL })
  try {
    const a = await login(page, 'A')
    await page.getByRole('button', { name: 'Todo', exact: true }).click()
    await createTodo(page, title)
    const original = (await (await page.request.get('/api/agenda')).json()).todos
      .find((item: { title: string }) => item.title === title)
    expect(original.id).toBeTruthy()

    const other = await second.newPage()
    await other.goto('/')
    await login(other, 'B')
    await other.getByRole('button', { name: 'Todo', exact: true }).click()
    await expect(other.getByPlaceholder('할 일을 입력하세요')).toBeVisible()
    await expect(other.getByText(title, { exact: true })).toHaveCount(0)
    await logout(other)
    expect(await login(other, 'A')).toBe(a)
    await other.getByText(title, { exact: true }).click()
    const dialog = other.getByRole('dialog', { name: '투두 상세' })
    await dialog.getByLabel('이름').fill(edited)
    await dialog.getByLabel('메모').fill('두 번째 브라우저에서 수정')
    await saveTodo(other, () => dialog.getByRole('button', { name: '저장' }).click())
    const row = (target: Page) => target.getByRole('listitem').filter({ hasText: edited })
    await saveTodo(other, () => row(other).getByRole('button', { name: '완료로 표시' }).click())

    await page.reload()
    await expect(row(page).getByRole('button', { name: '완료 취소' })).toBeVisible()
    const updated = await (await page.request.get('/api/agenda')).json()
    expect(updated.todos).toContainEqual(expect.objectContaining({
      id: original.id, title: edited, memo: '두 번째 브라우저에서 수정', completed: true,
    }))
    await row(page).hover()
    await saveTodo(page, () => row(page).getByRole('button', { name: '삭제' }).click())
    await other.reload()
    await expect(other.getByPlaceholder('할 일을 입력하세요')).toBeVisible()
    await expect(row(other)).toHaveCount(0)
    const after = await (await other.request.get('/api/agenda')).json()
    expect(after.todos).not.toContainEqual(expect.objectContaining({ id: original.id }))
  } finally {
    await Promise.all([second.close(), cleanupAccountA(request, title, edited)])
  }
})

test('소유권을 확인한 게스트 할 일 10개를 두 번 가져와도 같은 10개만 남는다', async ({ page, request }, info) => {
  test.setTimeout(60000)
  const tag = randomUUID().slice(0, 8)
  const titles = Array.from({ length: 10 }, (_, i) => `발표 준비 ${i + 1} · ${tag}`)
  await page.getByRole('button', { name: 'Todo', exact: true }).click()
  const input = page.getByPlaceholder('할 일을 입력하세요')
  for (const title of titles) {
    await input.fill(title)
    await input.press('Enter')
  }
  const original = await page.evaluate(() => localStorage.getItem('todo-store'))
  const user = await login(page, 'A')
  const sent: string[] = []
  page.on('request', req => {
    if (req.url().endsWith('/api/todos/batch')) sent.push(req.headers()['x-sync-change-id'])
  })
  const count = async () => {
    const { todos } = await (await page.request.get('/api/agenda')).json()
    return todos.filter((t: { title: string }) => titles.includes(t.title)).length
  }
  try {
    expect(await count()).toBe(0)
    for (let round = 1; round <= 2; round++) {
      await page.getByRole('button', { name: '계정 메뉴' }).click()
      await page.getByRole('button', { name: '게스트 자료 가져오기' }).click()
      const copy = page.getByRole('button', { name: '개인 목록에 복사' })
      await expect(copy).toBeDisabled()
      await page.getByRole('checkbox', { name: '제 자료이며 이 계정에 저장하겠습니다.' }).check()
      if (round === 1) await info.attach('기기 자료 이전 확인', { body: await page.screenshot(), contentType: 'image/png' })
      await copy.click()
      await expect.poll(() => sent.length).toBe(round * 10)
      await expect(page.getByText('동기화 중…')).toBeHidden()
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect.poll(count).toBe(10)
      await page.keyboard.press('Escape')
      // Simulate importing an original copy from a second device with no local receipt.
      if (round === 1) await page.evaluate((id) => {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('sync:' + id + ':imported:guest:')) localStorage.removeItem(key)
        }
      }, user)
    }
    expect(sent.slice(0, 10)).toEqual(sent.slice(10))
    expect(new Set(sent).size).toBe(10)
    expect(await page.evaluate(() => localStorage.getItem('todo-store'))).toBe(original)
  } finally {
    await cleanupAccountA(request, ...titles)
  }
})

test('서버 저장 직후 응답 유실과 계정 전환이 겹쳐도 원래 계정에서만 같은 변경을 재시도한다', async ({ page, request }) => {
  const title = '응답 유실 · ' + randomUUID().slice(0, 8)
  const a = await login(page, 'A')
  const attempts: string[] = []
  let committed = false
  await page.route('**/api/todos/batch', async route => {
    const headers = route.request().headers()
    expect(headers['x-sync-account']).toBe(a)
    attempts.push(headers['x-sync-change-id'])
    if (!committed) {
      const response = await route.fetch()
      expect(response.status()).toBe(204)
      committed = true
    }
    await route.abort()
  })
  try {
    await page.getByRole('button', { name: 'Todo', exact: true }).click()
    const input = page.getByPlaceholder('할 일을 입력하세요')
    await input.fill(title)
    await input.press('Enter')
    await expect(page.getByRole('alert')).toContainText('동기화 대기 1건')
    expect(committed).toBe(true)
    await logout(page)
    await login(page, 'B')
    await expect(page.getByText(title, { exact: true })).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await logout(page)
    await page.unroute('**/api/todos/batch')
    const retried = page.waitForResponse(res => res.url().endsWith('/api/todos/batch'))
    await login(page, 'A')
    const res = await retried
    expect(res.status()).toBe(204)
    expect(res.headers()['x-sync-replayed']).toBe('true')
    expect(new Set(attempts)).toEqual(new Set([res.request().headers()['x-sync-change-id']]))
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByText(title, { exact: true })).toHaveCount(1)
    const { todos } = await (await page.request.get('/api/agenda')).json()
    expect(todos.filter((item: { title: string }) => item.title === title)).toMatchObject([{ version: 1 }])
  } finally {
    await cleanupAccountA(request, title)
  }
})
