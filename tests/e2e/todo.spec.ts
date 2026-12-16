import { expect, test, type Page } from '@playwright/test'

async function addTodo(page: Page, title: string) {
  await page.getByPlaceholder('할 일을 입력하세요').fill(title)
  await page.getByRole('button', { name: '투두 추가', exact: true }).click()
  return page.getByRole('listitem').filter({ hasText: title })
}

test.describe('게스트 할 일', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/**', (route) => route.abort('connectionrefused'))
    await page.goto('/')
    await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Todo', exact: true }).click()
  })

  test('할 일을 추가하면 목록에 표시되고 입력란이 비워진다', async ({ page }) => {
    const row = await addTodo(page, '과제 제출')
    await expect(row).toBeVisible()
    await expect(page.getByPlaceholder('할 일을 입력하세요')).toHaveValue('')
  })

  test('완료 표시와 취소에 따라 제목의 취소선이 바뀐다', async ({ page }) => {
    const row = await addTodo(page, '자료 조사')
    const title = row.getByText('자료 조사', { exact: true })
    await row.getByRole('button', { name: '완료로 표시' }).click()
    await expect(title).toHaveCSS('text-decoration-line', 'line-through')
    await row.getByRole('button', { name: '완료 취소' }).click()
    await expect(title).toHaveCSS('text-decoration-line', 'none')
  })

  test('선택한 할 일만 삭제한다', async ({ page }) => {
    const keep = await addTodo(page, '보고서 작성')
    const remove = await addTodo(page, '초안 작성')
    await remove.hover()
    await remove.getByRole('button', { name: '삭제', exact: true }).click()
    await expect(remove).toHaveCount(0)
    await expect(keep).toBeVisible()
  })

  test('새로고침 후에도 할 일과 완료 상태가 유지된다', async ({ page }) => {
    const row = await addTodo(page, '발표 연습')
    await row.getByRole('button', { name: '완료로 표시' }).click()
    await page.reload()
    await expect(row.getByRole('button', { name: '완료 취소' })).toBeVisible()
  })
})
