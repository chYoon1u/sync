import { describe, expect, it, vi } from 'vitest'
import { YouTubePlayerAdapter } from '@/services/YouTubePlayerAdapter'
import type { YouTubePlayer } from '@/services/youtubeIframe'
import { usePlayerStore } from '@/store/usePlayerStore'
import type { MediaPlayer } from '@/types/player'
import { createTestPlayer } from '../../fixtures/mediaPlayer'

function createSDK() {
  return {
    loadVideoById: vi.fn(), pauseVideo: vi.fn(), playVideo: vi.fn(), stopVideo: vi.fn(),
    seekTo: vi.fn(), setVolume: vi.fn(), destroy: vi.fn(),
    getVideoData: vi.fn(), getDuration: vi.fn(), getCurrentTime: vi.fn(),
  } satisfies YouTubePlayer
}

function exerciseControls(player: MediaPlayer) {
  usePlayerStore.setState(usePlayerStore.getInitialState(), true)
  const store = usePlayerStore.getState()
  store.addTrack({
    youtubeId: 'sampleVideo', youtubeUrl: '', title: '연습곡',
    artist: '연주자', thumbnail: '', durationMs: 180_000,
  })
  store.setPlayer(player)
  store.playAt(0, 12_345)
  store.setPlayerState('playing')
  store.togglePlay()
  store.setPlayerState('paused')
  store.togglePlay()
  store.seekTo(30_000)
  store.setVolume(40)
  expect(usePlayerStore.getState().progressMs).toBe(30_000)
  store.closePlayer()
}

describe('MediaPlayer 계약', () => {
  it('시험용 플레이어에는 시작 위치와 탐색 위치를 밀리초로 전달한다', () => {
    const fake = createTestPlayer()
    exerciseControls(fake)
    expect(fake.play).toHaveBeenCalledExactlyOnceWith('sampleVideo', 12_345)
    expect(fake.pause).toHaveBeenCalledOnce()
    expect(fake.resume).toHaveBeenCalledOnce()
    expect(fake.seek).toHaveBeenCalledExactlyOnceWith(30_000)
    expect(fake.setVolume.mock.calls).toEqual([[70], [40]])
    expect(fake.stop).toHaveBeenCalledOnce()
  })

  it('YouTubePlayerAdapter는 30,000ms 탐색을 SDK의 30초 호출 한 번으로 변환한다', () => {
    const sdk = createSDK()
    exerciseControls(new YouTubePlayerAdapter(sdk))
    expect(sdk.loadVideoById).toHaveBeenCalledExactlyOnceWith('sampleVideo', 12.345)
    expect(sdk.pauseVideo).toHaveBeenCalledOnce()
    expect(sdk.playVideo).toHaveBeenCalledOnce()
    expect(sdk.seekTo).toHaveBeenCalledExactlyOnceWith(30, true)
    expect(sdk.setVolume.mock.calls).toEqual([[70], [40]])
    expect(sdk.stopVideo).toHaveBeenCalledOnce()
  })
})
