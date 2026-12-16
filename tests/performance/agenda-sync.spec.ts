import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { expect, test as base, type Locator, type Page } from '@playwright/test'
import type { CalendarEvent, SharedCalendar } from '../../src/types/calendar'

function button(scope: Page | Locator, name: string) {
  return scope.getByRole('button', { name, exact: true })
}

async function signIn(page: Page, id: 'A' | 'B') {
  // 창 전환 시 실행되는 보조 갱신이 실시간 측정에 섞이지 않도록 한다.
  await page.addInitScript(() => {
    window.addEventListener('focus', (event) => event.stopImmediatePropagation())
  })
  await page.goto('/')
  await button(page, '로그인').click()
  await button(page, `시험 계정 ${id}`).click()
  await expect(button(page, '계정 메뉴')).toHaveText(`시험 계정 ${id}`)
  await button(page, 'Calendar').click()
  await expect(page.getByTestId('agenda-sync')).toHaveText('실시간', { timeout: 15_000 })
}

// 시간 초과 시에도 소유자가 이 실행에서 만든 캘린더와 하위 일정을 정리한다.
const test = base.extend<{ calendar: string }>({
  calendar: async ({ page }, runTest) => {
    const calendar = '실시간 측정 · ' + randomUUID()
    await signIn(page, 'A')
    await runTest(calendar)

    const calendars: SharedCalendar[] = await (await page.request.get('/api/calendars')).json()
    const created = calendars.find((item) => item.name === calendar && item.role === 'OWNER')
    if (!created) return
    const { id } = await (await page.request.get('/api/me')).json()
    const { csrfHeader, csrfToken } = await (await page.request.get('/api/auth/config')).json()
    const headers = { [csrfHeader]: csrfToken, 'X-Sync-Account': id }
    const deleted = await page.request.delete(`/api/calendars/${created.id}`, { headers })
    expect(deleted.status()).toBe(204)
  },
})

async function shareCalendar(owner: Page, member: Page, calendar: string) {
  await button(owner, '공유 캘린더').click()
  const manage = owner.getByRole('dialog', { name: '공유 캘린더 관리' })
  await manage.getByLabel('새 캘린더 이름').fill(calendar)
  await button(manage, '만들기').click()
  await button(manage, calendar).click()
  await manage.getByLabel('초대할 이메일').fill('b@sync.example')
  await manage.getByLabel('초대 권한').selectOption('VIEWER')
  await button(manage, '초대하기').click()
  await expect(manage.getByText('수락 대기 중 · 1')).toBeVisible()
  await button(member, '공유 캘린더').click()
  const inbox = member.getByRole('dialog', { name: '공유 캘린더 관리' })
  await button(inbox.getByRole('listitem').filter({ hasText: calendar }), '수락').click()
  await expect(button(inbox, calendar)).toBeVisible()
  await expect(manage.getByLabel('b@sync.example 권한')).toHaveValue('VIEWER')
  await button(inbox, '공유 창 닫기').click()
  await button(manage, '공유 창 닫기').click()
}

test('같은 공유 일정을 100회 저장할 때 다른 브라우저의 목록에 반영되는 시간', async ({
  page: owner, browser, baseURL, calendar,
}, info) => {
  const second = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
  try {
    const member = await second.newPage()
    await signIn(member, 'B')
    await shareCalendar(owner, member, calendar)
    await Promise.all([button(owner, '오늘').click(), button(member, '오늘').click()])
    const day = owner.getByRole('dialog', { name: '날짜 상세' })
    const list = member.getByRole('dialog', { name: '날짜 상세' })
    const title = (index: number) => `반영 확인 ${calendar.slice(-8)} · ${String(index).padStart(3, '0')}`
    const input = day.getByLabel('일정 제목')
    const save = button(day, '일정 저장')
    await button(day, '일정 추가').click()
    await input.fill(title(0))
    await day.getByLabel('일정 캘린더').selectOption({ label: calendar })
    await save.click()
    const first = button(list, '일정 상세 ' + title(0))
    await expect(first).toContainText(calendar)
    await first.scrollIntoViewIfNeeded()
    await expect(first).toBeInViewport()

    const samplesMs: number[] = []
    for (let i = 1; i <= 100; i++) {
      const previous = title(i - 1)
      const next = title(i)
      await button(day, '일정 상세 ' + previous).click()
      await input.fill(next)
      await expect(save).toBeEnabled()
      await expect(list.getByText(previous, { exact: true })).toBeVisible()

      // 클릭 호출과 Playwright 왕복을 포함한다. 일반 expect의 재시도 간격 대신 매 렌더링 프레임에 확인한다.
      const start = performance.now()
      const [, elapsed] = await Promise.all([
        save.click(),
        member.waitForFunction((title) => {
          const row = document.querySelector<HTMLElement>(`[role="dialog"][aria-label="날짜 상세"] button[aria-label="일정 상세 ${title}"]`)
          return row && row.offsetHeight > 0 && row.innerText.includes(title)
        }, next, { polling: 'raf', timeout: 10_000 }).then(() => performance.now() - start),
      ])
      samplesMs.push(Number(elapsed.toFixed(2)))
    }

    await expect(list.getByText(title(100), { exact: true })).toBeInViewport()
    const events: CalendarEvent[] = (await (await member.request.get('/api/agenda')).json()).events
    expect(events.find((event) => event.title === title(100))).toMatchObject({ version: 101 })
    expect(samplesMs).toHaveLength(100)
    const sorted = [...samplesMs].sort((a, b) => a - b)
    const result = {
      count: samplesMs.length,
      p50Ms: sorted[49],
      p95Ms: sorted[94],
      maxMs: sorted[99],
      samplesMs,
    }
    await info.attach('agenda-sync.json', { contentType: 'application/json', body: JSON.stringify(result, null, 2) })
    console.log(`agenda-sync n=${result.count} p50=${result.p50Ms}ms p95=${result.p95Ms}ms max=${result.maxMs}ms`)
  } finally {
    await second.close()
  }
})
