import { expect, test, type Page, type TestInfo } from '@playwright/test'

test.use({ timezoneId: 'Asia/Seoul' })

test.beforeEach(async ({ page }) => {
  await page.route('**/api/me', route => route.fulfill({ status: 401 }))
  await page.clock.install({ time: new Date('2026-12-16T22:57:00+09:00') })
  await page.clock.pauseAt(new Date('2026-12-16T22:59:00+09:00'))
})

async function capture(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })
}

for (const permission of ['granted', 'denied'] as const) {
  test(`집중 타이머가 다른 화면에서 종료되고 알림 권한을 지킨다 (${permission})`, async ({ page }, testInfo) => {
    // 새로고침 전후에 생성된 시스템 알림을 같은 탭에서 함께 센다.
    await page.addInitScript(state => {
      class TestNotification {
        static permission = state
        constructor(_title: string, options?: NotificationOptions) {
          const messages = JSON.parse(sessionStorage.getItem('test-notifications') ?? '[]')
          sessionStorage.setItem('test-notifications', JSON.stringify([...messages, options?.body]))
        }
      }
      Object.defineProperty(window, 'Notification', { value: TestNotification })
    }, permission)
    const notifications = () => page.evaluate(() =>
      JSON.parse(sessionStorage.getItem('test-notifications') ?? '[]'))
    const expected = permission === 'granted' ? ['1분 타이머 완료'] : []
    await page.goto('/')
    const timer = page.getByRole('button', { name: 'Timer', exact: true })
    await timer.click()
    await page.getByLabel('타이머 분').fill('1')
    await page.getByRole('button', { name: '시작', exact: true }).click()
    await expect(page.getByText('01:00', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Calendar', exact: true }).click()
    const notice = page.getByTestId('timer-completion')
    await page.clock.fastForward(59_000)
    await expect(notice).toHaveCount(0)
    expect(await notifications()).toEqual([])
    await page.clock.runFor(2_000)
    await expect(notice).toContainText('1분 타이머 완료')
    await expect.poll(notifications).toEqual(expected)
    await capture(page, testInfo, `uc9-timer-${permission}`)
    await page.getByRole('button', { name: '타이머 완료 알림 닫기' }).click()
    await timer.click()
    await expect(page.getByText('00:00', { exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByText('00:00', { exact: true })).toBeVisible()
    await page.clock.runFor(2_000)
    await expect(notice).toHaveCount(0)
    expect(await notifications()).toEqual(expected)
  })
}

test('설정 시각에 미완료 할 일만 한 번 이월하고 수동 이월과 완료 상태를 보존한다', async ({ page }, testInfo) => {
  await page.goto('/')
  const todo = page.getByRole('button', { name: 'Todo', exact: true })
  await todo.click()
  const add = async (title: string) => {
    await page.getByPlaceholder('할 일을 입력하세요').fill(title)
    await page.getByRole('button', { name: '투두 추가', exact: true }).click()
    return page.getByRole('listitem').filter({ hasText: title })
  }
  const pending = await add('발표 연습')
  const done = await add('자료 조사')
  await done.getByRole('button', { name: '완료로 표시' }).click()
  await page.getByLabel('완료 시간', { exact: true }).fill('22:00')
  const manual = await add('도서 반납')
  await manual.getByRole('button', { name: '다음 날로 넘기기' }).click()
  await expect(manual).toHaveCount(0)

  const settings = page.getByRole('button', { name: '설정', exact: true })
  await settings.click()
  const enabled = page.getByRole('switch', { name: '할 일 자동 이월' })
  await expect(enabled).not.toBeChecked()
  await enabled.click()
  await page.getByLabel('자동 이월 시각').fill('23:00')
  await page.getByRole('button', { name: '이월 설정 저장' }).click()
  await capture(page, testInfo, 'uc9-rollover-settings')
  await settings.click()
  await page.clock.fastForward(59_000)
  await expect(pending).toContainText('12월 16일')
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  await page.clock.runFor(2_000)
  // Todo 화면을 다시 열기 전에 다른 화면에서도 저장까지 끝났는지 확인한다.
  await expect.poll(() => page.evaluate(() => {
    const { state } = JSON.parse(localStorage.getItem('todo-store')!)
    return state.todos.find((item: { title: string }) => item.title === '발표 연습')?.dueDate
  })).toBe('2026-12-17')
  await todo.click()
  const verifyDates = async () => {
    await page.getByRole('button', { name: /All Dates/ }).click()
    await expect(page.getByRole('listitem')).toHaveCount(3)
    await expect(pending).toContainText('12월 17일')
    await expect(manual).toContainText('12월 17일')
    await expect(done).toContainText('12월 16일')
    await expect(done.getByRole('button', { name: '완료 취소' })).toBeVisible()
  }
  await verifyDates()
  await page.reload()
  await verifyDates()
  await capture(page, testInfo, 'uc9-rollover-result')

  await page.clock.fastForward(10 * 60_000)
  const date = page.getByLabel('시작 날짜', { exact: true })
  await expect(date).toHaveValue('2026-12-17')
  const suggested = await add('내일 준비')
  await expect(suggested).toContainText('12월 17일')
  await date.fill('2026-12-16')
  await expect(page.getByText(/자정까지 끝내지 않으면/)).toBeVisible()
  const late = await add('마감 후 오늘 지정')
  await expect(late).toContainText('12월 16일')
  await date.fill('2026-12-15')
  const backdated = await add('어제 기록')
  await page.reload()
  await page.getByRole('button', { name: /All Dates/ }).click()
  await expect(late).toContainText('12월 16일')
  await capture(page, testInfo, 'uc9-after-cutoff')
  await page.clock.fastForward(50 * 60_000)
  await expect(late).toContainText('12월 17일')
  await expect(suggested).toContainText('12월 17일')
  await expect(pending).toContainText('12월 17일')
  await expect(manual).toContainText('12월 17일')
  await expect(done).toContainText('12월 16일')
  await expect(backdated).toContainText('12월 15일')
  await expect(date).toHaveValue('2026-12-17')
  await expect(page.getByText(/기본 날짜가 내일/)).toHaveCount(0)
  await capture(page, testInfo, 'uc9-after-midnight')
})
