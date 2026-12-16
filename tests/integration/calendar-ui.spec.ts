import { randomUUID } from 'node:crypto'
import { expect, test as base, type Locator, type Page } from '@playwright/test'
import type { CalendarEvent, SharedCalendar } from '../../src/types/calendar'

function button(scope: Page | Locator, name: string) {
  return scope.getByRole('button', { name, exact: true })
}

async function openCalendar(page: Page, id: 'A' | 'B') {
  // 다른 창으로 전환할 때 사용하는 복구용 새로고침 없이도 변경이 전달되어야 한다.
  await page.addInitScript(() => {
    window.addEventListener('focus', (event) => event.stopImmediatePropagation())
  })
  await page.goto('/')
  await button(page, '로그인').click()
  await button(page, `시험 계정 ${id}`).click()
  await expect(button(page, '계정 메뉴')).toHaveText(`시험 계정 ${id}`)
  await button(page, 'Calendar').click()
  await expect(page.getByTestId('agenda-sync')).toHaveText('실시간', { timeout: 10_000 })
}

async function openSharing(page: Page) {
  await button(page, '공유 캘린더').click()
  return page.getByRole('dialog', { name: '공유 캘린더 관리' })
}

async function events(page: Page): Promise<CalendarEvent[]> {
  const agenda = await page.request.get('/api/agenda')
  expect(agenda.status()).toBe(200)
  return (await agenda.json()).events
}

// 화면이 저장 직후 멈추거나 테스트 시간이 초과돼도 이번 실행에서 만든 자료만 정리한다.
const test = base.extend<{ names: { title: string; calendar: string } }>({
  names: async ({ page }, runTest) => {
    const tag = randomUUID().slice(0, 8)
    const title = `발표 준비 회의 · ${tag}`
    const calendar = `팀 프로젝트 · ${tag}`
    await openCalendar(page, 'A')
    await runTest({ title, calendar })

    const { csrfHeader, csrfToken } = await (await page.request.get('/api/auth/config')).json()
    const { id } = await (await page.request.get('/api/me')).json()
    const headers = { [csrfHeader]: csrfToken, 'X-Sync-Account': id }
    for (const item of await events(page)) {
      if (item.title === title && !item.calendarId) {
        expect.soft((await page.request.delete(`/api/events/${item.id}?baseVersion=${item.version}`, { headers })).status()).toBe(204)
      }
    }
    // 공유 일정을 포함해 초대와 구성원도 캘린더와 함께 삭제된다.
    const calendars: SharedCalendar[] = await (await page.request.get('/api/calendars')).json()
    for (const item of calendars) {
      if ([calendar, calendar + ' 초안'].includes(item.name) && item.role === 'OWNER') {
        expect.soft((await page.request.delete(`/api/calendars/${item.id}`, { headers })).status()).toBe(204)
      }
    }
  },
})

test('개인 일정을 다음 해로 이동해도 같은 일정이 한 번만 저장된다', async ({ page, names }) => {
  await button(page, '오늘').click()
  const day = page.getByRole('dialog', { name: '날짜 상세' })
  const row = button(day, `일정 상세 ${names.title}`)
  await button(day, '일정 추가').click()
  await day.getByLabel('일정 제목').fill(names.title)
  await day.getByLabel('일정 날짜').fill('2026-12-31')
  await day.getByLabel('일정 설명').fill('발표 자료 검토')
  await button(day, '일정 저장').click()
  await expect(row).toContainText('발표 자료 검토')
  await expect(page.getByTestId('calendar-day-2026-12-31')).toHaveAttribute('aria-pressed', 'true')
  const original = (await events(page)).find((event) => event.title === names.title)
  expect(original).toMatchObject({ date: '2026-12-31', version: 1 })

  await row.click()
  await day.getByLabel('일정 날짜').fill('2027-01-01')
  await button(day, '일정 저장').click()
  await expect(page.getByRole('heading', { name: '2027년 1월', exact: true })).toBeVisible()
  await expect(page.getByTestId('calendar-day-2027-01-01')).toHaveAttribute('aria-pressed', 'true')
  await expect(row).toContainText('발표 자료 검토')
  expect((await events(page)).filter((event) => event.title === names.title))
    .toEqual([{ ...original, date: '2027-01-01', version: 2 }])
  await page.getByTestId('calendar-day-2026-12-31').click()
  await expect(row).toHaveCount(0)
  await page.getByTestId('calendar-day-2027-01-01').click()
  await row.click()
  await button(day, '일정 삭제').click()
  const removal = page.waitForResponse((res) =>
    res.request().method() === 'DELETE' && new URL(res.url()).pathname === `/api/events/${original?.id}`)
  await button(day, '삭제 확인').click()
  const removed = await removal
  expect(new URL(removed.url()).searchParams.get('baseVersion')).toBe('2')
  expect(removed.status()).toBe(204)
  await expect(button(day, '일정 추가')).toBeVisible()
  await expect(row).toHaveCount(0)
  expect((await events(page)).some((event) => event.id === original?.id)).toBe(false)
})

test('충돌을 비교하는 도중 또 변경되면 최신 버전을 다시 확인한 후에만 내 입력을 저장한다', async ({ page, names }) => {
  await button(page, '오늘').click()
  const day = page.getByRole('dialog', { name: '날짜 상세' })
  const row = button(day, '일정 상세 ' + names.title)
  await button(day, '일정 추가').click()
  await day.getByLabel('일정 제목').fill(names.title)
  await day.getByLabel('시작 시간').fill('14:00')
  await button(day, '일정 저장').click()
  await row.click()
  await day.getByLabel('시작 시간').fill('16:00')
  const original = (await events(page)).find((item) => item.title === names.title)!
  const path = '/api/events/' + original.id
  const { csrfHeader, csrfToken } = await (await page.request.get('/api/auth/config')).json()
  const externalChange = async (baseVersion: number, startTime: string) => {
    const response = await page.request.put(path, {
      headers: { [csrfHeader]: csrfToken },
      data: { title: original.title, date: original.date, baseVersion, startTime },
    })
    expect(response.status()).toBe(200)
  }
  await externalChange(1, '15:00')
  await expect(button(day, '최신 내용 불러오기')).toBeVisible()
  await button(day, '일정 저장').click()
  const conflict = day.getByRole('alert', { name: '일정 충돌' })
  await expect(conflict).toContainText('15:00')
  await externalChange(2, '15:30')
  await button(conflict, '내 변경으로 저장').click()
  await expect(conflict).toContainText('15:30')
  await expect(conflict).toContainText('16:00')
  await button(conflict, '내 변경으로 저장').click()
  await expect(row).toContainText('16:00')
  const revisions = await (await page.request.get(path + '/revisions')).json()
  expect(revisions).toMatchObject([
    { version: 4, startTime: '16:00' }, { version: 3, startTime: '15:30' },
    { version: 2, startTime: '15:00' }, { version: 1, startTime: '14:00' },
  ])
})

test('공유 초대·권한이 실시간으로 반영되고 같은 버전의 동시 편집은 충돌과 이력으로 확인할 수 있다', async ({
  page: owner, browser, baseURL, names,
}, info) => {
  test.setTimeout(60_000)
  const second = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
  async function capture(page: Page, name: string) {
    await info.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
  }
  try {
    const member = await second.newPage()
    await openCalendar(member, 'B')
    const inbox = await openSharing(member)
    const invitation = inbox.getByRole('listitem').filter({ hasText: names.calendar })
    await expect(inbox.getByLabel('새 캘린더 이름')).toBeEnabled()
    await expect(invitation).toHaveCount(0)
    const manage = await openSharing(owner)
    const draft = names.calendar + ' 초안'
    await manage.getByLabel('새 캘린더 이름').fill(draft)
    await button(manage, '만들기').click()
    await button(manage, draft).click()
    await button(manage, '이름 변경').click()
    await manage.getByLabel('캘린더 이름 변경').fill(names.calendar)
    await button(manage, '저장').click()
    await button(manage, names.calendar).click()
    await manage.getByLabel('초대할 이메일').fill('b@sync.example')
    await manage.getByLabel('초대 권한').selectOption('VIEWER')
    const invite = owner.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/invitations'))
    await button(manage, '초대하기').click()
    expect((await invite).status()).toBe(204)
    await expect(invitation).toBeVisible()
    await button(manage, '공유 창 닫기').click()

    await button(owner, '오늘').click()
    const day = owner.getByRole('dialog', { name: '날짜 상세' })
    const rowName = `일정 상세 ${names.title}`
    await button(day, '일정 추가').click()
    await day.getByLabel('일정 제목').fill(names.title)
    await day.getByLabel('일정 캘린더').selectOption({ label: names.calendar })
    await day.getByLabel('시작 시간').fill('14:00')
    await button(day, '일정 저장').click()
    await expect(button(day, rowName)).toContainText(names.calendar)
    await expect(button(day, rowName)).toContainText('14:00')
    const original = (await events(owner)).find((event) => event.title === names.title)
    expect(original).toMatchObject({ startTime: '14:00', version: 1 })
    const path = `/api/events/${original?.id}`

    await button(invitation, '거절').click()
    await expect(invitation).toHaveCount(0)
    await expect(button(inbox, names.calendar)).toHaveCount(0)
    await openSharing(owner)
    await button(manage, names.calendar).click()
    await manage.getByLabel('초대할 이메일').fill('b@sync.example')
    await button(manage, '초대하기').click()
    await expect(manage.getByText('수락 대기 중 · 1')).toBeVisible()
    await expect(invitation).toBeVisible()
    await button(invitation, '수락').click()
    await expect(button(inbox, names.calendar)).toBeVisible()
    const role = manage.getByLabel('b@sync.example 권한')
    await expect(role).toHaveValue('VIEWER')
    await button(inbox, '공유 창 닫기').click()
    await button(member, '오늘').click()
    const memberDay = member.getByRole('dialog', { name: '날짜 상세' })
    await button(memberDay, rowName).click()
    await expect(memberDay.getByText('보기 전용', { exact: true })).toBeVisible()
    const memberTime = memberDay.getByLabel('시작 시간')
    await expect(memberTime).toBeDisabled()
    await expect(memberTime).toHaveValue('14:00')
    await expect(button(memberDay, '일정 저장')).toHaveCount(0)
    await expect(button(memberDay, '일정 삭제')).toHaveCount(0)
    await capture(member, 'viewer')

    // B의 창을 닫거나 다시 열지 않고 편집 권한으로 전환되는지 확인한다.
    await role.selectOption('EDITOR')
    await expect(role).toHaveValue('EDITOR')
    await expect(memberTime).toBeEnabled()
    await capture(owner, 'members')
    await button(manage, '공유 창 닫기').click()

    // 두 사람이 v1을 열고 A가 입력한 상태에서 B가 먼저 저장한다.
    await button(day, rowName).click()
    const ownerTime = day.getByLabel('시작 시간')
    await expect(ownerTime).toHaveValue('14:00')
    await ownerTime.fill('16:00')
    await memberTime.fill('15:00')
    const saved = member.waitForResponse((res) => res.request().method() === 'PUT' && res.url().endsWith(path))
    await button(memberDay, '일정 저장').click()
    const update = await saved
    expect(update.request().postDataJSON()).toMatchObject({ baseVersion: 1, startTime: '15:00' })
    expect(update.status()).toBe(200)
    expect(await update.json()).toMatchObject({ id: original?.id, version: 2, startTime: '15:00' })
    await expect(button(memberDay, rowName)).toContainText('15:00')
    await expect(button(day, '최신 내용 불러오기')).toBeVisible()
    await expect(ownerTime).toHaveValue('16:00')

    const blocked = owner.waitForResponse((res) => res.request().method() === 'PUT' && res.url().endsWith(path))
    await button(day, '일정 저장').click()
    const stale = await blocked
    expect(stale.request().postDataJSON()).toMatchObject({ baseVersion: 1, startTime: '16:00' })
    expect(stale.status()).toBe(409)
    expect(await stale.json()).toMatchObject({ current: { id: original?.id, version: 2, startTime: '15:00' } })
    const conflict = day.getByRole('alert', { name: '일정 충돌' })
    await expect(conflict).toContainText('15:00')
    await expect(conflict).toContainText('16:00')
    await expect(button(conflict, '내 변경으로 저장')).toBeEnabled()
    await conflict.scrollIntoViewIfNeeded()
    await capture(owner, 'conflict')

    await button(conflict, '최신 내용 불러오기').click()
    await expect(conflict).toHaveCount(0)
    await expect(ownerTime).toHaveValue('15:00')
    await button(day, '변경 이력').click()
    const history = day.getByRole('region', { name: '일정 변경 이력' })
    const rows = history.getByRole('listitem')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText(/v2 · 수정.*시험 계정 B.*15:00/)
    await expect(rows.nth(1)).toContainText(/v1 · 생성.*시험 계정 A.*14:00/)
    await history.scrollIntoViewIfNeeded()
    await capture(owner, 'history')
    await button(day, '변경 이력').click()
    await button(day, '취소').click()
    await expect(button(day, rowName)).toContainText('15:00')
    expect((await events(owner)).find((event) => event.id === original?.id))
      .toMatchObject({ version: 2, startTime: '15:00' })
    await capture(owner, 'updated')

    await openSharing(owner)
    await button(manage, names.calendar).click()
    owner.once('dialog', (dialog) => dialog.accept())
    await button(manage, 'b@sync.example 내보내기').click()
    await expect(role).toHaveCount(0)
    await expect(button(memberDay, rowName)).toHaveCount(0)
    owner.once('dialog', (dialog) => dialog.accept())
    await button(manage, '캘린더 삭제').click()
    await expect(button(manage, names.calendar)).toHaveCount(0)
    await button(manage, '공유 창 닫기').click()
    await expect(button(day, rowName)).toHaveCount(0)
  } finally {
    await second.close()
  }
})
