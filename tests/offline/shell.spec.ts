import { expect, test } from '@playwright/test'

test('웹 배포판은 연결이 끊겨도 화면과 게스트 할 일을 다시 연다', async ({ page, context }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible()
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await context.setOffline(true)
  const response = await page.reload({ waitUntil: 'domcontentloaded' })
  expect(response?.fromServiceWorker()).toBe(true)
  await page.getByRole('button', { name: 'Todo', exact: true }).click()
  const input = page.getByPlaceholder('할 일을 입력하세요')
  await input.fill('오프라인 발표 연습')
  await input.press('Enter')
  const task = page.getByText('오프라인 발표 연습', { exact: true })
  await expect(task).toBeVisible()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(task).toBeVisible()
})

test('정적 파일만 캐시하고 API와 로그인 오류 화면에는 오프라인 응답을 제공하지 않는다', async ({
  page, context, baseURL,
}) => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  const cached = await page.evaluate(async () => {
    await fetch('/api/auth/config', { cache: 'no-store' }).catch(() => undefined)
    const names = await caches.keys()
    const requests = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()))
    return requests.flat().map((request) => request.url)
  })
  expect(cached).toContain(baseURL + '/index.html')
  expect(cached).toContainEqual(expect.stringMatching(/\/assets\/.+\.js$/))
  expect(cached).toContainEqual(expect.stringMatching(/\/assets\/.+\.css$/))
  for (const entry of cached) {
    const url = new URL(entry)
    expect(url.origin).toBe(baseURL)
    expect(url.search).toBe('')
    expect(url.pathname).toMatch(/^\/(?:index\.html|[\w-]+\.svg|assets\/[\w.-]+\.(?:js|css|svg|png|webp|woff2?))$/)
  }
  await context.setOffline(true)
  expect(await page.evaluate(() => fetch('/api/me', { cache: 'no-store' }).then(() => true, () => false))).toBe(false)
  await expect(page.goto('/?login=error')).rejects.toThrow(/net::ERR_/)
})
