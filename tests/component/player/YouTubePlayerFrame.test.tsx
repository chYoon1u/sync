import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, cleanup } from '@testing-library/react'
import { StrictMode } from 'react'
import { YouTubePlayerFrame } from '@/components/player/YouTubePlayerFrame'
import type { YouTubePlayerOptions } from '@/services/youtubeIframe'
import { usePlayerStore } from '@/store/usePlayerStore'
import { switchWorkspace } from '@/store/workspace'

const states = { PLAYING: 1, PAUSED: 2, ENDED: 0 }
const track = { youtubeId: 'first', youtubeUrl: '', title: 'YouTube 영상', artist: 'YouTube',
  thumbnail: '', durationMs: 0 }

class MockPlayer {
  events: YouTubePlayerOptions['events']
  constructor(_target: HTMLElement, options: YouTubePlayerOptions) {
    this.events = options.events
    instances.push(this)
  }
  loadVideoById = vi.fn()
  getVideoData = vi.fn(() => ({ video_id: 'first', title: '연습곡', author: '연주자' }))
  getCurrentTime = vi.fn(() => 12.3456)
  getDuration = vi.fn(() => 90.1234)
  playVideo = vi.fn()
  pauseVideo = vi.fn()
  seekTo = vi.fn()
  setVolume = vi.fn()
  stopVideo = vi.fn(() => this.events.onStateChange({ data: states.ENDED }))
  destroy = vi.fn()
}

const instances: MockPlayer[] = []

beforeEach(() => {
  vi.useFakeTimers()
  instances.length = 0
  vi.stubGlobal('YT', { PlayerState: states, Player: MockPlayer })
  usePlayerStore.setState(usePlayerStore.getInitialState(), true)
  const store = usePlayerStore.getState()
  store.addTrack(track)
  store.addTrack({ ...track, youtubeId: 'second' })
  store.playAt(0, 5000)
})

afterEach(() => {
  cleanup()
  switchWorkspace(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function mount() {
  const view = render(<StrictMode><YouTubePlayerFrame /></StrictMode>)
  await act(async () => { await Promise.resolve() })
  expect(instances).toHaveLength(1)
  const sdk = instances[0]
  act(() => sdk.events.onReady({ target: sdk }))
  return { sdk, ...view }
}

describe('YouTubePlayerFrame', () => {
  it('영상이 없을 때는 SDK를 요청하지 않고 스크립트 실패 후 재생 버튼으로 다시 연결한다', async () => {
    vi.stubGlobal('YT', undefined)
    const store = usePlayerStore.getState()
    store.clearPlaylist()
    render(<YouTubePlayerFrame />)
    const findScript = () => document.querySelector('script[src="https://www.youtube.com/iframe_api"]')
    expect(findScript()).toBeNull()
    act(() => {
      store.addTrack(track)
      store.playAt(0, 2000)
    })
    await act(async () => { findScript()!.dispatchEvent(new Event('error')) })
    expect(usePlayerStore.getState().playerState).toBe('error')
    expect(findScript()).toBeNull()

    vi.stubGlobal('YT', { PlayerState: states, Player: MockPlayer })
    await act(async () => { store.togglePlay() })
    const sdk = instances[0]
    act(() => sdk.events.onReady({ target: sdk }))
    expect(sdk.loadVideoById).toHaveBeenCalledExactlyOnceWith('first', 2)
  })

  it('대기 요청을 한 번 재생하고 진행 시간을 반올림하며 일시정지와 종료 때 갱신을 멈춘다', async () => {
    const { sdk, unmount } = await mount()
    expect(sdk.setVolume).toHaveBeenCalledExactlyOnceWith(70)
    expect(sdk.loadVideoById).toHaveBeenCalledExactlyOnceWith('first', 5)
    act(() => sdk.events.onStateChange({ data: states.PLAYING }))
    expect(usePlayerStore.getState()).toMatchObject({
      playerState: 'playing', progressMs: 12_346, durationMs: 90_123,
    })
    expect(usePlayerStore.getState().playlist[0]).toMatchObject({
      title: '연습곡', artist: '연주자', durationMs: 90_123,
    })
    sdk.getCurrentTime.mockReturnValue(13)
    act(() => { vi.advanceTimersByTime(500) })
    expect(usePlayerStore.getState().progressMs).toBe(13_000)
    act(() => sdk.events.onStateChange({ data: states.PAUSED }))
    sdk.getCurrentTime.mockClear()
    act(() => { vi.advanceTimersByTime(1000) })
    expect(sdk.getCurrentTime).not.toHaveBeenCalled()
    expect(usePlayerStore.getState().playerState).toBe('paused')
    unmount()
    expect(sdk.destroy).toHaveBeenCalledOnce()
    expect(usePlayerStore.getState()._player).toBeNull()
  })

  it('자연 종료에만 다음 곡을 요청하고 지연 도착한 이전 곡의 정보는 무시한다', async () => {
    const { sdk } = await mount()
    act(() => sdk.events.onStateChange({ data: states.ENDED }))
    expect(sdk.loadVideoById).toHaveBeenLastCalledWith('second', 0)
    act(() => sdk.events.onStateChange({ data: states.PLAYING }))
    expect(usePlayerStore.getState().playlist[1].title).toBe('YouTube 영상')
    expect(usePlayerStore.getState().progressMs).toBe(0)
    act(() => usePlayerStore.getState().closePlayer())
    expect(sdk.stopVideo).toHaveBeenCalledOnce()
    expect(sdk.loadVideoById).toHaveBeenCalledTimes(2)
    expect(usePlayerStore.getState().isPlayerOpen).toBe(false)
  })

  it('반복을 끄면 마지막 곡 종료 후 위치 갱신을 멈추고 재생 버튼을 누를 때만 처음부터 재생한다', async () => {
    const { sdk } = await mount()
    act(() => sdk.events.onStateChange({ data: states.ENDED }))
    sdk.getVideoData.mockReturnValue({ video_id: 'second', title: '마지막 곡', author: '연주자' })
    act(() => sdk.events.onStateChange({ data: states.PLAYING }))
    expect(usePlayerStore.getState().progressMs).toBe(12_346)
    act(() => {
      sdk.events.onStateChange({ data: states.ENDED })
      sdk.events.onStateChange({ data: states.ENDED })
      sdk.events.onStateChange({ data: states.PAUSED })
      vi.advanceTimersByTime(1000)
    })
    expect(usePlayerStore.getState()).toMatchObject({
      currentIndex: 1, playerState: 'stopped', progressMs: 0, isPlayerOpen: true,
    })
    expect(sdk.loadVideoById).toHaveBeenCalledTimes(2)
    expect(sdk.stopVideo).not.toHaveBeenCalled()
    act(() => usePlayerStore.getState().togglePlay())
    expect(sdk.loadVideoById).toHaveBeenNthCalledWith(3, 'second', 0)
  })

  it('재생 실패를 알리고 계정 전환 후에는 이전 플레이어의 콜백을 무시한다', async () => {
    const { sdk } = await mount()
    act(() => sdk.events.onError())
    expect(usePlayerStore.getState().playerState).toBe('error')
    act(() => switchWorkspace('other-user'))
    act(() => {
      sdk.events.onReady({ target: sdk })
      sdk.events.onStateChange({ data: states.PLAYING })
      sdk.events.onError()
    })
    expect(usePlayerStore.getState()).toMatchObject({
      _player: null, playerState: 'stopped', progressMs: 0, playlist: [],
    })
  })
})
