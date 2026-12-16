import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext } from '@playwright/test'

async function write(api: APIRequestContext, method: string, path: string, status: number,
                     data?: unknown, accountId?: string) {
  const config = await api.get('/api/auth/config')
  const { csrfHeader, csrfToken, localEnabled } = await config.json()
  expect(localEnabled, 'bootLocal 시험 계정이 필요합니다.').toBe(true)
  const headers: Record<string, string> = { [csrfHeader]: csrfToken }
  if (accountId) headers['X-Sync-Account'] = accountId
  const response = await api.fetch('/api' + path, { method, headers, data })
  expect(response.status(), `${method} ${path}`).toBe(status)
  return response
}

async function login(api: APIRequestContext, id: 'a' | 'b'): Promise<{ id: string; email: string }> {
  return (await write(api, 'POST', '/auth/local/' + id, 200)).json()
}

test('계정 전환 뒤 이전 계정의 저장 요청을 거절한다', async ({ request }) => {
  const previous = await login(request, 'a')
  const item = { id: randomUUID(), title: '계정 전환 ' + randomUUID(), dueDate: '2026-12-15' }
  const current = await login(request, 'b')
  expect(current.id).not.toBe(previous.id)
  const headers = { 'X-Sync-Account': previous.id }
  expect((await request.get('/api/agenda', { headers })).status()).toBe(401)
  try {
    // 새 세션의 유효한 CSRF 토큰이 있어도 이전 작업 공간의 변경은 저장할 수 없다.
    await write(request, 'POST', '/todos/batch', 401, { created: [item] }, previous.id)
  } finally {
    const agenda = await request.get('/api/agenda', { headers: { 'X-Sync-Account': current.id } })
    expect(agenda.status()).toBe(200)
    const { todos } = await agenda.json()
    const leaked = todos.some((todo: { id: string }) => todo.id === item.id)
    if (leaked) await write(request, 'DELETE', '/todos/' + item.id + '?baseVersion=1', 204)
    expect(leaked).toBe(false)
  }
})

test('개인 자료를 숨기고 초대 상태와 역할에 따라 공유 일정 접근을 제한한다', async ({
  request: owner, playwright, baseURL,
}) => {
  const other = await playwright.request.newContext({ baseURL })
  const date = '2026-12-31'
  const range = `/api/agenda?from=${date}&to=${date}`
  const tag = randomUUID()
  const cleanup = new Set<string>()
  try {
    const a = await login(owner, 'a')
    const b = await login(other, 'b')
    async function create(path: string, data: object) {
      const { id } = await (await write(owner, 'POST', path, 201, data)).json()
      if (path !== '/events') cleanup.add(`${path}/${id}` + (path === '/todos' ? '?baseVersion=1' : ''))
      return id as string
    }
    const todo = await create('/todos', { title: '개인 할 일 ' + tag, dueDate: date })
    const personal = await create('/events', { title: '개인 일정 ' + tag, date })
    const calendarId = await create('/calendars', { name: '공유 ' + tag })
    const calendar = '/calendars/' + calendarId
    const event = { calendarId, title: '공유 회의 ' + tag, date, startTime: '14:00' }
    const shared = await create('/events', event)
    const eventPath = '/events/' + shared
    const change = { ...event, startTime: '15:00', baseVersion: 1 }

    async function visibleToB(visible: boolean) {
      const result = await other.get(range)
      expect(result.status()).toBe(200)
      const { userId, todos, events } = await result.json()
      expect(userId).toBe(b.id)
      expect(todos).not.toContainEqual(expect.objectContaining({ id: todo }))
      expect(events).not.toContainEqual(expect.objectContaining({ id: personal }))
      expect(events.some((row: { id: string }) => row.id === shared)).toBe(visible)
    }

    expect((await owner.put('/api' + eventPath, { data: change })).status()).toBe(403)
    await write(owner, 'DELETE', calendar + '/members/' + a.id, 403)
    await write(other, 'POST', '/events', 403, event)
    await write(owner, 'POST', calendar + '/invitations', 204, { email: b.email, role: 'VIEWER' })
    await visibleToB(false)
    const inbox = await (await other.get('/api/invitations')).json()
    const invite = inbox.find((item: { calendarId: string }) => item.calendarId === calendarId)
    expect(invite).toBeDefined()
    await write(owner, 'POST', `/invitations/${invite.id}/accept`, 403)
    await write(other, 'POST', `/invitations/${invite.id}/accept`, 204)
    await visibleToB(true)
    await write(other, 'PUT', eventPath, 403, change)
    await write(other, 'DELETE', eventPath, 403)
    const unchanged = await (await owner.get(range)).json()
    expect(unchanged.events).toContainEqual(expect.objectContaining({ id: shared, startTime: '14:00' }))
    const member = calendar + '/members/' + b.id
    await write(owner, 'PATCH', member, 204, { role: 'EDITOR' })
    await write(other, 'PUT', '/todos/' + todo, 404, { title: '다른 계정' })
    await write(other, 'PUT', '/events/' + personal, 404, change)
    await write(other, 'PUT', eventPath, 200, change)
    const updated = await (await owner.get(range)).json()
    expect(updated.events).toContainEqual(expect.objectContaining({ id: shared, startTime: '15:00' }))
    const promote = { calendarId, title: '공유로 이동 ' + tag, date }
    const moved = await (await write(owner, 'PUT', '/events/' + personal, 200, { ...promote, baseVersion: 1 })).json()
    expect(moved).toMatchObject({ ...promote, id: personal })
    expect((await (await other.get(range)).json()).events).toContainEqual(moved)
    await write(other, 'PUT', '/events/' + personal, 403, { title: '개인으로 이동', date })
    const visibleHistory = await (await other.get('/api/events/' + personal + '/revisions')).json()
    expect(visibleHistory).toMatchObject([{ version: 2, title: promote.title }])
    const stale = await write(owner, 'PUT', eventPath, 409, { ...change, startTime: '16:00' })
    expect(await stale.json()).toMatchObject({ current: { id: shared, version: 2, startTime: '15:00' } })
    await write(owner, 'DELETE', eventPath + '?baseVersion=1', 409)
    const history = '/api' + eventPath + '/revisions'
    expect(await (await owner.get(history)).json()).toMatchObject([
      { version: 2, action: 'UPDATE', editorId: b.id, startTime: '15:00' },
      { version: 1, action: 'CREATE', editorId: a.id, startTime: '14:00' },
    ])
    await write(owner, 'DELETE', member, 204)
    await visibleToB(false)
    expect((await other.get(history)).status()).toBe(404)
    await write(other, 'POST', '/events', 403, event)
    await write(other, 'PUT', eventPath, 404, event)
    await write(owner, 'DELETE', eventPath + '?baseVersion=2', 204)
    const deleted = await write(owner, 'PUT', eventPath, 409, { ...change, baseVersion: 2 })
    expect(await deleted.json()).toMatchObject({ current: { version: 3, deletedAt: expect.any(String) } })
    expect((await (await owner.get(history)).json())[0]).toMatchObject({ version: 3, action: 'DELETE' })
  } finally {
    await other.dispose()
    // A failed assertion before the move may leave the test's private event behind.
    const { events } = await (await owner.get(range)).json()
    for (const item of events) {
      if (!item.calendarId && item.title === '개인 일정 ' + tag) {
        await write(owner, 'DELETE', `/events/${item.id}?baseVersion=${item.version}`, 204)
      }
    }
    for (const path of [...cleanup].reverse()) await write(owner, 'DELETE', path, 204)
  }
})
