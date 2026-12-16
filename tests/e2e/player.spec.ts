import { expect, test, type Page } from '@playwright/test'

// Serve a fake SDK at the external script URL so the real loader, adapter,
// store and UI all participate in playback.
const iframeApi = `
  (() => {
    const PlayerState = { ENDED: 0, PLAYING: 1, PAUSED: 2 }
    class Player {
      constructor(element, options) {
        this.events = options.events
        this.frame = document.createElement('iframe')
        this.frame.addEventListener('mock-ended', () => {
          this.position = this.getDuration()
          this.change(PlayerState.ENDED)
        })
        this.frame.title = '테스트 동영상'
        this.frame.style.cssText = 'width:100%;height:100%;border:0'
        this.frame.srcdoc = '<body style="margin:0;height:100vh;display:grid;place-items:center;background:#171717;color:white;font:14px sans-serif">YouTube IFrame API · 모의 플레이어</body>'
        element.replaceWith(this.frame)
        window.recordPlayerCall('mount')
        queueMicrotask(() => this.events.onReady({ target: this }))
      }
      change(data) {
        this.state = data
        this.events.onStateChange({ target: this, data })
      }
      loadVideoById(id, start = 0) {
        window.recordPlayerCall('load', id, start)
        this.id = id
        this.position = 12.345
        this.change(PlayerState.PLAYING)
      }
      getPlayerState() { return this.state }
      getCurrentTime() { return this.position }
      getDuration() { return 95.25 }
      getVideoData() { return { video_id: this.id, title: '연습곡', author: 'Sync Studio' } }
      seekTo(seconds, ahead) {
        window.recordPlayerCall('seek', seconds, ahead)
        this.position = seconds
      }
      pauseVideo() { window.recordPlayerCall('pause'); this.change(PlayerState.PAUSED) }
      playVideo() { window.recordPlayerCall('play'); this.change(PlayerState.PLAYING) }
      setVolume(value) { window.recordPlayerCall('volume', value) }
      stopVideo() { window.recordPlayerCall('stop') }
      destroy() { window.recordPlayerCall('destroy'); this.frame.remove() }
    }
    window.YT = { Player, PlayerState }
    window.onYouTubeIframeAPIReady()
  })()
`

async function openPlayer(page: Page) {
  const calls: unknown[][] = []
  let searchAttempts = 0
  await page.exposeFunction('recordPlayerCall', (...args: unknown[]) => { calls.push(args) })
  await page.route('**/api/**', route => route.fulfill({ status: 401 }))
  await page.route(/^https:\/\//, route => {
    const url = new URL(route.request().url())
    if (url.hostname === 'www.youtube.com' && url.pathname === '/iframe_api') {
      return route.fulfill({ contentType: 'application/javascript', body: iframeApi })
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/youtube/v3/search') {
      if (++searchAttempts === 1) {
        return route.fulfill({
          status: 503,
          json: { error: { message: '일시적으로 검색할 수 없습니다.' } },
        })
      }
      return route.fulfill({ json: { items: [
        { id: { videoId: 'Search00001' }, snippet: { title: '검색한 곡', channelTitle: '연주자' } },
      ] } })
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/youtube/v3/videos') {
      return route.fulfill({ json: { items: [
        { id: 'Search00001', contentDetails: { duration: 'PT1M35S' } },
      ] } })
    }
    if (url.hostname === 'i.ytimg.com') {
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#27272a"/><path fill="white" d="M18 14v20l16-10z"/></svg>',
      })
    }
    return route.abort()
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'YouTube 음악' }).click()
  await page.getByRole('button', { name: 'YouTube 추가' }).click()
  return calls
}

test('URL로 재생하고 30초로 이동한 뒤 최소화와 복원 중 같은 플레이어를 유지한다', async ({ page }, testInfo) => {
  const calls = await openPlayer(page)
  await page.getByPlaceholder('YouTube URL 직접 추가').fill('https://youtu.be/Direct00001')
  await page.getByRole('button', { name: '바로 재생' }).click()

  const bar = page.getByTestId('player-bar')
  const position = bar.getByRole('slider', { name: '재생 위치' })
  await expect(bar).toContainText('연습곡')
  await expect(bar).toContainText('Sync Studio')
  await expect(position).toHaveAttribute('max', '95250')
  await expect(position).toHaveValue('12345')
  await position.fill('30000')
  await expect(bar.getByText('0:30', { exact: true })).toBeVisible()
  await bar.getByRole('button', { name: '일시정지' }).click()
  await bar.getByRole('button', { name: '재생', exact: true }).click()
  await bar.getByRole('button', { name: '음소거', exact: true }).click()

  await page.getByRole('button', { name: 'YouTube 창 최소화' }).click()
  await expect(bar.getByRole('button', { name: '일시정지' })).toBeVisible()
  await bar.getByTitle('YouTube 창 다시 열기').click()
  await expect(position).toHaveValue('30000')
  await testInfo.attach('uc7-mock-playback', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })
  await page.getByRole('button', { name: 'YouTube 창 완전히 닫기' }).click()
  await expect(bar).toHaveCount(0)
  await expect.poll(() => calls).toContainEqual(['destroy'])
  expect(calls.filter(([name]) => name !== 'volume')).toEqual([
    ['mount'], ['load', 'Direct00001', 0], ['seek', 30, true], ['pause'], ['play'], ['stop'], ['destroy'],
  ])
  expect(calls).toContainEqual(['volume', 0])
})

test('자연 종료 시 반복 설정을 따르고 한 곡 반복 중에도 수동으로 다음 곡을 재생한다', async ({ page }) => {
  const calls = await openPlayer(page)
  const dialog = page.getByRole('dialog', { name: 'YouTube 검색 및 추가' })
  const url = dialog.getByPlaceholder('YouTube URL 직접 추가')
  const bar = page.getByTestId('player-bar')
  const frame = page.getByTestId('youtube-player-frame').locator('iframe')
  const first = 'Direct00001'
  const last = 'Direct00002'
  const loads = () => calls.filter(([name]) => name === 'load')
  const expectedLoads: [string, string, number][] = []
  const expectPlayback = async (id: string) => {
    expectedLoads.push(['load', id, 0])
    await expect.poll(loads).toEqual(expectedLoads)
    await expect(bar.getByRole('button', { name: '일시정지' })).toBeVisible()
  }

  await url.fill(`https://youtu.be/${first}`)
  await dialog.getByRole('button', { name: '바로 재생' }).click()
  await expectPlayback(first)
  await page.getByRole('button', { name: 'YouTube 추가' }).click()
  await url.fill(`https://youtu.be/${last}`)
  await dialog.getByRole('button', { name: '추가', exact: true }).click()

  await frame.dispatchEvent('mock-ended')
  await expectPlayback(last)
  await frame.dispatchEvent('mock-ended')
  const play = bar.getByRole('button', { name: '재생', exact: true })
  await expect(play).toBeVisible()
  expect(loads()).toHaveLength(2)
  await play.click()
  await expectPlayback(last)

  await bar.getByRole('button', { name: '반복 꺼짐' }).click()
  await frame.dispatchEvent('mock-ended')
  await expectPlayback(first)

  await bar.getByRole('button', { name: '목록 반복' }).click()
  await expect(bar.getByRole('button', { name: '한 곡 반복' })).toBeVisible()
  await frame.dispatchEvent('mock-ended')
  await expectPlayback(first)
  await bar.getByRole('button', { name: '다음 곡' }).click()
  await expectPlayback(last)
})

test('검색 오류 후 재생을 시작하고 할 일과 달력을 계속 사용한다', async ({ page }, testInfo) => {
  const calls = await openPlayer(page)
  const dialog = page.getByRole('dialog', { name: 'YouTube 검색 및 추가' })
  const search = dialog.getByRole('button', { name: '검색', exact: true })
  await dialog.getByLabel('YouTube 검색', { exact: true }).fill('연주자')
  await search.click()
  const error = dialog.getByRole('alert')
  await expect(error).toContainText(/일시적으로 검색할 수 없습니다|VITE_YOUTUBE_API_KEY/)
  await testInfo.attach('uc7-search-error', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  })
  if ((await error.innerText()).includes('VITE_YOUTUBE_API_KEY')) {
    await dialog.getByPlaceholder('YouTube URL 직접 추가').fill('https://youtu.be/Direct00001')
    await dialog.getByRole('button', { name: '바로 재생' }).click()
    await expect.poll(() => calls).toContainEqual(['load', 'Direct00001', 0])
  } else {
    await search.click()
    const result = dialog.getByRole('listitem').filter({ hasText: '검색한 곡' })
    await result.getByRole('button', { name: '바로 재생' }).click()
    await expect(page.getByTestId('player-bar')).toContainText('검색한 곡')
    await expect.poll(() => calls).toContainEqual(['load', 'Search00001', 0])
  }
  await page.getByRole('button', { name: 'YouTube 창 최소화' }).click()
  await page.getByRole('button', { name: 'Todo', exact: true }).click()
  await page.getByPlaceholder('할 일을 입력하세요').fill('발표 연습')
  await page.getByRole('button', { name: '투두 추가', exact: true }).click()
  await expect(page.getByRole('listitem').filter({ hasText: '발표 연습' })).toBeVisible()
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  await expect(page.locator('button[aria-current="date"]')).toBeVisible()
  await expect(page.getByTestId('player-bar').getByRole('button', { name: '일시정지' })).toBeVisible()
})
