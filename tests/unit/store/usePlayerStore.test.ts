import { act } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { usePlayerStore } from '@/store/usePlayerStore'
import type { PlaylistTrack } from '@/types/player'
import { createTestPlayer } from '../../fixtures/mediaPlayer'

const makeTrack = (n: number): Omit<PlaylistTrack, 'id' | 'addedAt'> => ({
  youtubeId: `video-id-${n}`.padEnd(11, 'x'),
  youtubeUrl: `https://www.youtube.com/watch?v=video-id-${n}`,
  title: `Track ${n}`,
  artist: `Artist ${n}`,
  thumbnail: '',
  durationMs: 180000,
})

beforeEach(() => {
  usePlayerStore.setState(usePlayerStore.getInitialState(), true)
})

describe('usePlayerStore', () => {
  it('트랙을 추가하고 중복 영상은 막는다', () => {
    act(() => {
      usePlayerStore.getState().addTrack(makeTrack(1))
      usePlayerStore.getState().addTrack(makeTrack(1))
    })
    expect(usePlayerStore.getState().playlist).toHaveLength(1)
  })

  it('플레이어 창을 열고 최소화해도 세션을 유지한다', () => {
    act(() => {
      usePlayerStore.getState().openPlayer()
      usePlayerStore.getState().minimizePlayer()
    })
    expect(usePlayerStore.getState().isPlayerOpen).toBe(true)
    expect(usePlayerStore.getState().isPlayerMinimized).toBe(true)
  })

  it('완전히 닫을 때 영상 재생을 정지한다', () => {
    const player = createTestPlayer()
    usePlayerStore.getState().setPlayer(player)

    act(() => usePlayerStore.getState().closePlayer())

    expect(player.stop).toHaveBeenCalledOnce()
    expect(usePlayerStore.getState().isPlayerOpen).toBe(false)
    expect(usePlayerStore.getState().playerState).toBe('stopped')
  })

  it('playAt과 seekTo는 위치를 밀리초 그대로 전달하고 런타임 객체를 저장하지 않는다', () => {
    const player = createTestPlayer()
    const store = usePlayerStore.getState()
    store.addTrack(makeTrack(1))
    store.setPlayer(player)
    store.playAt(0, 12_345)
    store.seekTo(30_000)
    expect(player.play).toHaveBeenCalledExactlyOnceWith(makeTrack(1).youtubeId, 12_345)
    expect(player.seek).toHaveBeenCalledExactlyOnceWith(30_000)
    expect(usePlayerStore.getState()).toMatchObject({ isPlayerOpen: true, progressMs: 30_000 })
    const saved = JSON.parse(localStorage.getItem('youtube-player-store')!).state
    expect(saved).not.toHaveProperty('_player')
    expect(saved).not.toHaveProperty('pendingPlayIndex')
    expect(saved.playlist[0].youtubeId).toBe(makeTrack(1).youtubeId)
  })

  it('준비 전에 선택을 바꾸고 목록을 정렬해도 마지막 요청 위치와 볼륨을 한 번만 적용한다', () => {
    const player = createTestPlayer()
    const store = usePlayerStore.getState()
    store.addTrack(makeTrack(1))
    store.addTrack(makeTrack(2))
    store.playAt(0)
    store.playAt(1, 45_500)
    store.reorderQueue(1, 0)
    store.setVolume(52)
    expect(usePlayerStore.getState().playerState).toBe('loading')
    store.setPlayer(player)
    expect(player.setVolume).toHaveBeenCalledExactlyOnceWith(52)
    expect(player.play).toHaveBeenCalledExactlyOnceWith(makeTrack(2).youtubeId, 45_500)
    expect(usePlayerStore.getState().pendingPlayIndex).toBeNull()
  })

  it('대기 중인 곡을 지우면 플레이어가 준비돼도 다른 곡을 시작하지 않는다', () => {
    const player = createTestPlayer()
    const store = usePlayerStore.getState()
    store.addTrack(makeTrack(1))
    store.addTrack(makeTrack(2))
    store.playAt(0)
    store.removeTrack(usePlayerStore.getState().playlist[0].id)
    store.setPlayer(player)
    expect(player.play).not.toHaveBeenCalled()
    store.togglePlay()
    expect(player.play).toHaveBeenCalledExactlyOnceWith(makeTrack(2).youtubeId, 0)
    store.clearPlaylist()
    expect(player.stop).toHaveBeenCalledOnce()
    expect(usePlayerStore.getState().playerState).toBe('stopped')
  })

  it('한 곡 반복은 자연 종료에만 적용하고 수동 이전·다음 곡은 목록을 순환한다', () => {
    const player = createTestPlayer()
    const store = usePlayerStore.getState()
    store.addTrack(makeTrack(1))
    store.addTrack(makeTrack(2))
    store.setPlayer(player)
    store.playPrev()
    store.playNext()
    store.toggleRepeat()
    store.toggleRepeat()
    store.onTrackEnded()
    store.playNext()
    expect(player.play.mock.calls).toEqual([2, 1, 1, 2].map(n => [makeTrack(n).youtubeId, 0]))
  })

  it.each([false, true])('한 곡짜리 목록은 반복을 껐을 때 정지하고 다시 재생하면 처음부터 시작한다 (셔플 %s)', shuffle => {
    const player = createTestPlayer()
    const store = usePlayerStore.getState()
    store.addTrack(makeTrack(1))
    store.setPlayer(player)
    if (shuffle) store.toggleShuffle()
    store.playAt(0, 175_000)
    store.onTrackEnded()
    expect(player.play).toHaveBeenCalledOnce()
    expect(usePlayerStore.getState()).toMatchObject({
      currentIndex: 0, playerState: 'stopped', progressMs: 0, pendingPlayIndex: null,
    })
    store.togglePlay()
    expect(player.play).toHaveBeenLastCalledWith(makeTrack(1).youtubeId, 0)
    store.toggleRepeat()
    store.onTrackEnded()
    expect(player.play).toHaveBeenCalledTimes(3)
  })

  it('목록 반복에서는 마지막 곡이 끝나면 첫 곡으로 돌아간다', () => {
    const store = usePlayerStore.getState()
    const player = createTestPlayer()
    store.addTrack(makeTrack(1))
    store.addTrack(makeTrack(2))
    store.setPlayer(player)
    store.toggleRepeat()
    store.playAt(1)
    store.onTrackEnded()
    expect(player.play.mock.calls).toEqual([2, 1].map(n => [makeTrack(n).youtubeId, 0]))
  })

  it('셔플 중 재생 대기와 재정렬을 거쳐도 각 곡을 한 번씩만 재생한 뒤 멈춘다', () => {
    const store = usePlayerStore.getState()
    const player = createTestPlayer()
    for (const n of [1, 2, 3]) store.addTrack(makeTrack(n))
    store.toggleShuffle()
    store.playAt(0)
    store.playNext()
    store.reorderQueue(0, 2)
    store.setPlayer(player)
    expect(JSON.parse(localStorage.getItem('youtube-player-store')!).state).not.toHaveProperty('shuffleHistory')
    store.onTrackEnded()
    store.onTrackEnded()
    expect(player.play.mock.calls.map(([id]) => id).sort()).toEqual([2, 3].map(n => makeTrack(n).youtubeId))
    expect(usePlayerStore.getState().playerState).toBe('stopped')
  })

  it('셔플 목록 반복은 회차 경계에서도 직전 곡을 피하고 각 회차를 모두 재생한다', () => {
    const store = usePlayerStore.getState()
    const player = createTestPlayer()
    for (const n of [1, 2, 3]) store.addTrack(makeTrack(n))
    store.setPlayer(player)
    store.toggleShuffle()
    store.toggleRepeat()
    store.playAt(0)
    for (let i = 0; i < 5; i++) store.onTrackEnded()
    const ids = player.play.mock.calls.map(([id]) => id)
    expect(ids[2]).not.toBe(ids[3])
    expect(new Set(ids.slice(0, 3)).size).toBe(3)
    expect(new Set(ids.slice(3)).size).toBe(3)
  })

  it('반복 재생을 끄기 → 목록 → 한 곡 → 끄기 순서로 전환한다', () => {
    act(() => usePlayerStore.getState().toggleRepeat())
    expect(usePlayerStore.getState().repeatMode).toBe('context')
    act(() => usePlayerStore.getState().toggleRepeat())
    expect(usePlayerStore.getState().repeatMode).toBe('track')
    act(() => usePlayerStore.getState().toggleRepeat())
    expect(usePlayerStore.getState().repeatMode).toBe('off')
  })

  it('진행 시간이 재생 길이를 넘지 않도록 제한한다', () => {
    act(() => usePlayerStore.getState().setProgress(190000, 180000))
    expect(usePlayerStore.getState().progressMs).toBe(180000)
  })
})
