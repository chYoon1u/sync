import { expect, test, type Page } from '@playwright/test'

test.use({ timezoneId: 'Asia/Seoul' })

test.beforeEach(async ({ context, page }) => {
  await context.route('**/api/me', route => route.fulfill({ status: 401 }))
  await context.clock.install({ time: new Date('2026-12-16T09:00:00+09:00') })
  await context.clock.pauseAt(new Date('2026-12-16T09:01:00+09:00'))
  await context.addInitScript(() => {
    class TestNotification {
      static permission = 'granted'
      constructor(_title: string, options?: NotificationOptions) {
        // 창별로 기록해 동시 발송 시 한 창의 로그가 다른 창의 로그를 덮어쓰지 않게 한다.
        const messages = JSON.parse(sessionStorage.getItem('test-notifications') ?? '[]')
        const event = { body: options?.body, tag: options?.tag }
        sessionStorage.setItem('test-notifications', JSON.stringify([...messages, event]))
      }
    }
    Object.defineProperty(window, 'Notification', { value: TestNotification })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Timer', exact: true }).click()
})

async function expectNotifications(pages: Page[], expected: string[]) {
  // 실제 잠금 경합이 끝난 뒤 검사한다. 단계마다 알림을 보낸 창은 달라질 수 있다.
  await pages[0].evaluate(() => navigator.locks.request('timer-store:notifications', () => undefined))
  const logs = await Promise.all(pages.map(page => page.evaluate(() =>
    JSON.parse(sessionStorage.getItem('test-notifications') ?? '[]') as { body: string, tag: string }[])))
  const events = logs.flat()
  expect(events, JSON.stringify(logs)).toHaveLength(expected.length)
  expect(events.map(e => e.body).sort()).toEqual([...expected].sort())
  expect(new Set(events.map(e => e.tag)).size).toBe(expected.length)
  const stored = await pages[0].evaluate(async () => {
    const dbs = await indexedDB.databases()
    return dbs.some(db => db.name === 'sync-timer-notifications')
      && localStorage.getItem('timer-store:notifications') === null
  })
  expect(stored).toBe(true)
}

async function finishMinute(pages: Page[], expected: string[]) {
  const clock = pages[0].context().clock
  await clock.fastForward(59_000)
  await clock.runFor(1_500)
  for (const page of pages) {
    await expect(page.getByTestId('timer-completion')).toHaveText(expected.at(-1)!)
  }
  await expectNotifications(pages, expected)
}

test('실행 중 새 탭을 열거나 새로고침하면 두 탭에 완료를 표시하고 실행별로 한 번만 알린다', async ({ context, page }) => {
  await page.getByLabel('타이머 분').fill('1')
  const start = page.getByRole('button', { name: '시작', exact: true })
  const message = '1분 타이머 완료'
  await start.click()
  const other = await context.newPage()
  await other.goto('/')
  const pages = [page, other]
  for (const tab of pages) await expect(tab.getByText('01:00', { exact: true })).toBeVisible()
  await finishMinute(pages, [message])

  // 같은 본문이어도 새 실행의 알림은 한 번 더 전달해야 한다.
  await start.click()
  await other.reload()
  for (const tab of pages) await expect(tab.getByText('01:00', { exact: true })).toBeVisible()
  await finishMinute(pages, [message, message])

  await other.reload()
  await expect(other.getByText('00:00', { exact: true })).toBeVisible()
  await context.clock.runFor(2_000)
  await expect(other.getByTestId('timer-completion')).toHaveCount(0)
  await expectNotifications(pages, [message, message])
})

test('반복 루틴을 두 탭이 함께 실행하면 단계마다 한 번씩 알리고 다음 회차도 알린다', async ({ context, page }) => {
  await page.getByPlaceholder('루틴 이름').fill('반복 집중')
  await page.getByPlaceholder('분 단위: 25, 10, 25').fill('1, 1')
  await page.getByRole('checkbox', { name: '전체 루틴 반복' }).check()
  await page.getByRole('button', { name: '루틴 저장' }).click()
  await page.getByRole('button', { name: '실행', exact: true }).click()
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.getByRole('button', { name: '일시정지' })).toBeVisible()

  const expected: string[] = []
  for (const step of [1, 2, 1]) {
    expected.push(`${step}단계 · 1분 완료`)
    await finishMinute([page, other], expected)
  }
})

test('열려 있는 두 탭이 같은 예약 루틴을 각각 시작해도 한 번만 알린다', async ({ context, page }) => {
  await page.getByPlaceholder('루틴 이름').fill('아침 집중')
  await page.getByPlaceholder('분 단위: 25, 10, 25').fill('1')
  await page.getByLabel('루틴 자동 시작 시간').fill('09:02')
  await page.getByRole('button', { name: '루틴 저장' }).click()
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.getByText('아침 집중', { exact: true })).toBeVisible()
  await context.clock.fastForward(60_000)
  for (const tab of [page, other]) await expect(tab.getByRole('button', { name: '일시정지' })).toBeVisible()
  await finishMinute([page, other], ['1단계 · 1분 완료'])
})
