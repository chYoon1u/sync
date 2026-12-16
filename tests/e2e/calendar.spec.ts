import { expect, test, type Page } from '@playwright/test'

async function openEventForm(page: Page) {
  const date = await page.evaluate(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-15`
  })
  const cell = page.getByTestId(`calendar-day-${date}`)
  await cell.click()
  const day = page.getByRole('dialog', { name: '날짜 상세' })
  await day.getByRole('button', { name: '일정 추가', exact: true }).click()
  return { date, cell, day }
}

test.describe('게스트 캘린더', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/**', (route) => route.abort('connectionrefused'))
    await page.goto('/')
    await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  })

  test('현재 월과 오늘 날짜가 표시된다', async ({ page }) => {
    const month = await page.evaluate(() =>
      new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long' }))
    await expect(page.getByRole('heading', { name: month, exact: true })).toBeVisible()
    await expect(page.locator('button[aria-current="date"]')).toBeVisible()
    await expect(page.getByRole('button', { name: '공유 캘린더' })).toHaveCount(0)
  })

  test('선택한 날짜의 상세 창에서 개인 일정 입력을 시작한다', async ({ page }) => {
    const { date, cell, day } = await openEventForm(page)
    await expect(cell).toHaveAttribute('aria-pressed', 'true')
    await expect(day.getByLabel('일정 날짜')).toHaveValue(date)
    await expect(day.getByLabel('일정 캘린더').locator('option')).toHaveText(['개인'])
    await expect(day.getByRole('button', { name: '일정 저장' })).toBeDisabled()
  })

  test('일정을 저장하면 날짜 칸에 표시되고 새로고침 후에도 유지된다', async ({ page }) => {
    const { cell, day } = await openEventForm(page)
    await day.getByLabel('일정 제목').fill('팀 미팅')
    await day.getByLabel('시작 시간').fill('14:00')
    await day.getByRole('button', { name: '일정 저장' }).click()
    await expect(day.getByRole('button', { name: '일정 상세 팀 미팅' })).toContainText('14:00')
    await expect(cell.getByText('팀 미팅')).toBeVisible()
    await page.reload()
    await expect(cell.getByText('팀 미팅')).toBeVisible()
    await expect(cell).toContainText('14:00')
  })
})
