import { errors, expect, test, type Page } from '@playwright/test'

test.skip(process.env.SYNC_LIVE_YOUTUBE !== '1', '외부 YouTube 재생은 선택 실행')
test.use({ launchOptions: { args: ['--mute-audio'] } })

interface LivePlayer {
  getCurrentTime(): number
  getPlayerState(): number
  getVideoUrl(): string
}

async function startPlayback(page: Page, videoId: string) {
  expect(videoId).toMatch(/^[\w-]{11}$/)
  await page.route('**/api/me', route => route.fulfill({ status: 401 }))
  await page.goto('/')
  await page.getByRole('button', { name: 'YouTube 음악' }).click()
  const bar = page.getByTestId('player-bar')
  await bar.getByRole('button', { name: '음소거', exact: true }).click()
  const iframe = page.getByTestId('youtube-player-frame').locator('iframe')

  await page.getByRole('button', { name: 'YouTube 추가' }).click()
  await page.getByPlaceholder('YouTube URL 직접 추가').fill(`https://youtu.be/${videoId}`)
  await page.getByRole('button', { name: '바로 재생' }).click()
  const pause = bar.getByRole('button', { name: '일시정지' })
  const feedback = bar.getByRole('status').filter({ hasText: /재생 준비 중|재생 실패/ })
  await expect(feedback.or(pause)).toBeVisible({ timeout: 1000 })
  await expect(iframe).toBeVisible({ timeout: 15_000 })
  // 브라우저가 자동 재생을 막으면 사용자가 직접 재생을 누르는 흐름을 따른다.
  try {
    await pause.waitFor({ timeout: 5_000 })
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error
    await bar.getByRole('button', { name: '재생', exact: true }).click()
    await expect(pause).toBeVisible({ timeout: 20_000 })
  }

  // 조작은 화면에서만 하고 결과는 스토어의 낙관적 표시값과 독립적으로 읽는다.
  const readPlayback = () => iframe.evaluate(frame => {
    const { YT } = window as typeof window & { YT: { get(id: string): LivePlayer } }
    const player = YT.get(frame.id)
    return {
      id: new URL(player.getVideoUrl()).searchParams.get('v'),
      seconds: player.getCurrentTime(),
      state: player.getPlayerState(),
    }
  })
  const position = bar.getByRole('slider', { name: '재생 위치' })
  await expect.poll(async () => Number(await position.getAttribute('max'))).toBeGreaterThan(0)
  return { bar, videoId, position, pause, readPlayback }
}

test('실제 YouTube 영상의 30초 지점으로 이동하고 일시정지한다', async ({ page }, testInfo) => {
  test.setTimeout(60_000)
  const { bar, videoId, position, pause, readPlayback } = await startPlayback(page,
    process.env.SYNC_YOUTUBE_VIDEO_ID ?? 'M7lc1UVf-VE')
  await expect.poll(async () => Number(await position.getAttribute('max'))).toBeGreaterThan(32_000)
  await position.fill('30000')
  await expect.poll(async () => Math.abs((await readPlayback()).seconds - 30), {
    timeout: 10_000,
  }).toBeLessThanOrEqual(2)
  await pause.click()
  await expect(bar.getByRole('button', { name: '재생', exact: true })).toBeVisible()
  const result = await readPlayback()
  console.log('UC7', result)
  await testInfo.attach('uc7-live-playback', { body: JSON.stringify(result), contentType: 'application/json' })
  expect(result.id).toBe(videoId)
  expect(result.state).toBe(2)
  expect(Math.abs(result.seconds - 30)).toBeLessThanOrEqual(2)
})

test('실제 YouTube 영상이 끝나면 반복 꺼짐에서 멈추고 한 곡 반복에서 처음부터 다시 재생한다', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  // 짧은 영상을 탐색 없이 끝까지 재생해 SDK의 자연 종료 이벤트를 확인한다.
  const { bar, videoId, position, pause, readPlayback } = await startPlayback(page,
    process.env.SYNC_YOUTUBE_SHORT_VIDEO_ID ?? 'jNQXAC9IVRw')
  const play = bar.getByRole('button', { name: '재생', exact: true })
  await expect.poll(async () => (await readPlayback()).state, { timeout: 40_000 }).toBe(0)
  await expect(play).toBeVisible()
  await expect(position).toHaveValue('0')
  const stopped = await readPlayback()
  expect(stopped).toMatchObject({ id: videoId, state: 0 })
  await play.click()
  await expect(pause).toBeVisible({ timeout: 15_000 })
  await bar.getByRole('button', { name: '반복 꺼짐' }).click()
  await bar.getByRole('button', { name: '목록 반복' }).click()
  await expect.poll(async () => (await readPlayback()).seconds, { timeout: 20_000 }).toBeGreaterThan(8)
  await expect.poll(async () => {
    const { state, seconds } = await readPlayback()
    return state === 1 && seconds < 4
  }, { timeout: 30_000 }).toBe(true)
  await expect(pause).toBeVisible()
  const repeated = await readPlayback()
  expect(repeated).toMatchObject({ id: videoId, state: 1 })
  await pause.click()
  console.log('UC7 repeat', { stopped, repeated })
  await testInfo.attach('uc7-live-repeat', {
    body: JSON.stringify({ stopped, repeated }), contentType: 'application/json',
  })
})

test('실제 검색 결과를 재생 목록에 추가한다', async ({ page }) => {
  test.skip(process.env.SYNC_LIVE_YOUTUBE_SEARCH !== '1', 'Data API 키와 검색 할당량이 필요함')
  await page.route('**/api/me', route => route.fulfill({ status: 401 }))
  await page.goto('/')
  await page.getByRole('button', { name: 'YouTube 음악' }).click()
  await page.getByRole('button', { name: 'YouTube 추가' }).click()
  const dialog = page.getByRole('dialog', { name: 'YouTube 검색 및 추가' })
  await dialog.getByLabel('YouTube 검색', { exact: true }).fill('lofi piano')
  await dialog.getByRole('button', { name: '검색', exact: true }).click()
  const first = dialog.getByRole('listitem').first()
  await expect(first).toBeVisible({ timeout: 15_000 })
  const title = await first.locator('p').first().innerText()
  await first.getByRole('button', { name: '추가', exact: true }).click()
  await expect(page.getByTestId('player-bar')).toContainText(title)
  await expect(page.getByRole('button', { name: '재생 목록 (1)' })).toBeVisible()
})
