import { randomUUID } from 'node:crypto'
import { expect, test as base, type Locator, type Page } from '@playwright/test'

function button(scope: Page | Locator, name: string) {
  return scope.getByRole('button', { name, exact: true })
}

async function write(page: Page, method: string, path: string, expected: number, data?: unknown) {
  const { csrfHeader, csrfToken, localEnabled } = await (await page.request.get('/api/auth/config')).json()
  expect(localEnabled, 'bootLocal 시험 계정이 필요합니다.').toBe(true)
  const response = await page.request.fetch('/api' + path, {
    method, headers: { [csrfHeader]: csrfToken }, data,
  })
  expect(response.status(), `${method} ${path}`).toBe(expected)
  return response
}

async function openTodos(page: Page) {
  // 창 전환 시 자동 조회가 실시간 변경 전파를 대신하지 않게 한다.
  await page.addInitScript(() => {
    window.addEventListener('focus', (event) => event.stopImmediatePropagation())
  })
  await page.goto('/')
  await button(page, 'Calendar').click()
  await expect(page.getByTestId('agenda-sync')).toHaveText('실시간', { timeout: 10_000 })
  await expect(button(page, '새로고침')).toBeEnabled()
  await button(page, 'Todo').click()
  await expect(page.getByRole('combobox', { name: '할 일 캘린더' })).toBeEnabled()
}

type SharedGroup = { calendarId: string; name: string; memberPath: string; title: string }

const test = base.extend<{ member: Page; group: SharedGroup }>({
  member: async ({ browser, baseURL }, runTest) => {
    const second = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
    try {
      await runTest(await second.newPage())
    } finally {
      await second.close()
    }
  },
  group: async ({ page: owner, member }, runTest) => {
    await write(owner, 'POST', '/auth/local/a', 200)
    const b = await (await write(member, 'POST', '/auth/local/b', 200)).json()
    const tag = randomUUID().slice(0, 8)
    const name = `기말 프로젝트 · ${tag}`
    const title = `발표 자료 검토 · ${tag}`
    const { id } = await (await write(owner, 'POST', '/calendars', 201, { name })).json()
    const calendar = `/calendars/${id}`
    try {
      await write(owner, 'POST', calendar + '/invitations', 204, { email: b.email, role: 'EDITOR' })
      const inbox = await (await member.request.get('/api/invitations')).json()
      const invitation = inbox.find((item: { calendarId: string }) => item.calendarId === id)
      expect(invitation).toBeDefined()
      await write(member, 'POST', `/invitations/${invitation.id}/accept`, 204)
      await runTest({ calendarId: id, name, title, memberPath: `${calendar}/members/${b.id}` })
    } finally {
      // 이 테스트에서 만든 캘린더와 그 안에 속한 자료만 함께 정리한다.
      await write(owner, 'DELETE', calendar, 204)
    }
  },
})

test('공유 할 일의 완료와 보기 전용 전환, 구성원 삭제가 새로고침 없이 반영된다', async ({
  page: owner, member, group,
}, info) => {
  test.setTimeout(60_000)
  await Promise.all([openTodos(owner), openTodos(member)])
  const details = (page: Page) => button(page, `할 일 상세 ${group.title}`)
  const row = (page: Page) => page.getByRole('listitem').filter({ has: details(page) })
  const saved = (page: Page) => page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/api/todos/batch'))

  const destination = owner.getByRole('combobox', { name: '할 일 캘린더' })
  await destination.selectOption(group.calendarId)
  await expect(destination).toHaveValue(group.calendarId)
  await owner.getByPlaceholder('할 일을 입력하세요').fill(group.title)
  const created = saved(owner)
  await button(owner, '투두 추가').click()
  expect((await created).status()).toBe(204)
  await expect(details(owner)).toContainText(group.name)
  await expect(details(member)).toContainText(group.name)
  await expect(button(row(owner), '완료로 표시')).toBeEnabled()

  const completed = saved(member)
  await button(row(member), '완료로 표시').click()
  expect((await completed).status()).toBe(204)
  await expect(button(row(owner), '완료 취소')).toBeEnabled()
  await info.attach('공유 할 일 완료 반영', { body: await owner.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

  await details(member).click()
  const dialog = member.getByRole('dialog', { name: '투두 상세' })
  await expect(button(dialog, '저장')).toBeEnabled()
  await write(owner, 'PATCH', group.memberPath, 204, { role: 'VIEWER' })
  await expect(dialog.getByText('보기 전용', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: '이름', exact: true })).toBeDisabled()
  await expect(button(dialog, '저장')).toBeDisabled()
  await expect(button(row(member), '완료 취소')).toBeDisabled()
  await expect(button(row(member), '삭제')).toHaveCount(0)
  await info.attach('공유 할 일 보기 전용', { body: await member.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

  await write(owner, 'DELETE', group.memberPath, 204)
  await expect(dialog.getByRole('alert')).toContainText('접근 권한이 변경되었습니다')
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await expect(details(member)).toHaveCount(0)
  await button(dialog, '상세 창 닫기').click()
  await expect(member.getByRole('option', { name: group.name })).toHaveCount(0)
  await expect(button(row(owner), '완료 취소')).toBeEnabled()
})

test('오프라인 충돌을 비교하고 다시 적용하며, 탈퇴한 멤버의 대기 변경은 반영하지 않는다', async ({
  page: owner, member, group,
}, info) => {
  const { title, calendarId, memberPath } = group
  const dueDate = await member.evaluate(() => {
    const now = new Date()
    return new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  })
  const { id } = await (await write(owner, 'POST', '/todos', 201, { title, dueDate, calendarId })).json()
  const latest = title + ' 수정'
  await openTodos(member)
  const toggle = (name: string, action: string) => button(member.getByRole('listitem').filter({ hasText: name }), action)
  const pending = button(member, '보류된 변경 1건 확인')
  const dialog = member.getByRole('dialog', { name: '동기화 충돌' })
  const saved = async () => {
    const rows = (await (await owner.request.get('/api/agenda')).json()).todos
    return rows.find((t: { id: string }) => t.id === id)
  }
  await member.context().setOffline(true)
  await toggle(title, '완료로 표시').click()
  await expect(member.getByRole('alert')).toContainText('동기화 대기 1건')
  await write(owner, 'PUT', '/todos/' + id, 200, { title: latest, dueDate, calendarId, baseVersion: 1 })
  await member.context().setOffline(false)
  await pending.click()
  await expect(dialog).toContainText(latest)
  expect(await saved()).toMatchObject({ title: latest, completed: false, version: 2 })
  await info.attach('오프라인 충돌', { body: await member.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  await button(dialog, '이 버전에 내 변경 적용').click()
  await expect.poll(saved).toMatchObject({ title, completed: true, version: 3 })
  await expect(pending).toBeHidden()
  await member.context().setOffline(true)
  await toggle(title, '완료 취소').click()
  await expect(member.getByRole('alert')).toContainText('동기화 대기 1건')
  await write(owner, 'DELETE', memberPath, 204)
  await member.context().setOffline(false)
  await pending.click()
  await expect(dialog).toContainText('접근할 수 없는 공유 자료')
  await expect(member.getByText(title)).toHaveCount(0)
  expect(await saved()).toMatchObject({ title, completed: true, version: 3 })
  member.once('dialog', prompt => prompt.accept())
  await button(dialog, '서버 내용 유지').click()
  await expect(pending).toBeHidden()
})
