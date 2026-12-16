import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import type { CalendarEvent } from '../../src/types/calendar'
import type { Todo } from '../../src/types/todo'

test('인증된 탭을 오프라인으로 새로 열어 편집한 뒤 할 일과 일정을 한 번씩 반영한다', async ({ page, context }) => {
  const api = page.request
  const tag = randomUUID().slice(0, 8)
  const title = '자료 검토 · ' + tag
  const eventTitle = '발표 연습 · ' + tag
  async function headers() {
    const { csrfHeader, csrfToken, localEnabled } = await (await api.get('/api/auth/config')).json()
    expect(localEnabled).toBe(true)
    return { [csrfHeader]: csrfToken }
  }
  expect((await api.post('/api/auth/local/a', { headers: await headers() })).ok()).toBe(true)
  const data = async () => {
    const { todos, events } = await (await api.get('/api/agenda')).json()
    return {
      todos: todos.filter((t: Todo) => t.title.includes(tag)),
      events: events.filter((e: CalendarEvent) => e.title.includes(tag)),
    }
  }
  try {
    await page.goto('/')
    await expect(page.getByRole('button', { name: '계정 메뉴' })).toHaveText('시험 계정 A')
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await context.setOffline(true)
    await page.getByRole('button', { name: 'Todo', exact: true }).click()
    const input = page.getByPlaceholder('할 일을 입력하세요')
    await input.fill(title)
    await input.press('Enter')
    await page.getByRole('button', { name: 'Calendar', exact: true }).click()
    await page.getByRole('button', { name: '오늘', exact: true }).click()
    const day = page.getByRole('dialog', { name: '날짜 상세' })
    await day.getByRole('button', { name: '일정 추가' }).click()
    await day.getByLabel('일정 제목').fill(eventTitle)
    await day.getByRole('button', { name: '일정 저장' }).click()
    await expect(page.getByRole('alert')).toContainText('동기화 대기 2건')
    expect((await page.reload({ waitUntil: 'domcontentloaded' }))?.fromServiceWorker()).toBe(true)
    await expect(page.getByRole('button', { name: '계정 메뉴' })).toHaveText('시험 계정 A')
    await page.getByRole('button', { name: '오늘', exact: true }).click()
    await day.getByRole('button', { name: '일정 상세 ' + eventTitle }).click()
    await day.getByLabel('일정 설명').fill('오프라인 변경')
    await day.getByRole('button', { name: '일정 저장' }).click()
    await page.getByRole('button', { name: 'Todo', exact: true }).click()
    await page.getByRole('listitem').filter({ hasText: title }).getByRole('button', { name: '완료로 표시' }).click()
    await expect(page.getByRole('alert')).toContainText('동기화 대기 4건')
    await context.setOffline(false)
    await expect(page.getByRole('alert')).toBeHidden({ timeout: 12000 })
    await expect.poll(data).toMatchObject({
      todos: [{ title, completed: true, version: 2 }],
      events: [{ title: eventTitle, description: '오프라인 변경', version: 2 }],
    })
    await page.reload()
    await expect(page.getByText(title, { exact: true })).toHaveCount(1)
  } finally {
    await context.setOffline(false)
    const { todos, events } = await data()
    for (const [kind, rows] of [['todos', todos], ['events', events]] as const) {
      for (const item of rows) {
        expect.soft((await api.delete(`/api/${kind}/${item.id}?baseVersion=${item.version}`, { headers: await headers() })).status()).toBe(204)
      }
    }
  }
})
