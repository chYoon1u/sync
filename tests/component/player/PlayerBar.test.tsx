import { beforeEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { PlayerBar } from '@/components/player/PlayerBar'
import { usePlayerStore } from '@/store/usePlayerStore'
import type { PlaylistTrack } from '@/types/player'
import { createTestPlayer } from '../../fixtures/mediaPlayer'

const track: PlaylistTrack = {
  id: 'track-1',
  youtubeId: 'dQw4w9WgXcQ',
  youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  title: 'Test Track',
  artist: 'Test Artist',
  thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  durationMs: 180000,
  addedAt: '2026-06-11T00:00:00.000Z',
}

beforeEach(() => {
  usePlayerStore.setState({
    playlist: [],
    currentIndex: 0,
    playerState: 'stopped',
    progressMs: 0,
    durationMs: 0,
    repeatMode: 'off',
    isPlayerOpen: false,
    isPlayerMinimized: false,
    volume: 70,
    pendingPlayIndex: null,
    _player: null,
  })
})

describe('PlayerBar', () => {
  it('플레이어 세션이 열리면 하단 바를 표시한다', () => {
    usePlayerStore.setState({ playlist: [track], isPlayerOpen: true })
    render(<PlayerBar />)
    expect(screen.getByTestId('player-bar')).toHaveClass('w-full')
    expect(screen.getByText(track.title)).toBeInTheDocument()
  })

  it('플레이어를 완전히 닫으면 하단 바를 숨긴다', () => {
    render(<PlayerBar />)
    expect(screen.queryByTestId('player-bar')).not.toBeInTheDocument()
  })

  it('재생 버튼과 슬라이더가 MediaPlayer에 재생 명령과 밀리초 단위 위치를 전달한다', () => {
    const player = createTestPlayer()
    usePlayerStore.setState({ playlist: [track], isPlayerOpen: true })
    const { setPlayer, setPlayerState } = usePlayerStore.getState()
    setPlayer(player)
    render(<PlayerBar />)

    fireEvent.click(screen.getByRole('button', { name: '재생' }))
    expect(player.play).toHaveBeenCalledExactlyOnceWith(track.youtubeId, 0)
    expect(screen.getByRole('status')).toHaveTextContent('재생 준비 중')
    act(() => setPlayerState('playing'))

    fireEvent.change(screen.getByRole('slider', { name: '재생 위치' }), {
      target: { value: '30000' },
    })
    expect(player.seek).toHaveBeenCalledExactlyOnceWith(30_000)
    expect(screen.getByText('0:30')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('slider', { name: '볼륨' }), { target: { value: '45' } })
    expect(player.setVolume).toHaveBeenCalledTimes(2)
    expect(player.setVolume).toHaveBeenNthCalledWith(1, 70)
    expect(player.setVolume).toHaveBeenNthCalledWith(2, 45)

    fireEvent.click(screen.getByRole('button', { name: '일시정지' }))
    expect(player.pause).toHaveBeenCalledOnce()
    act(() => setPlayerState('paused'))
    fireEvent.click(screen.getByRole('button', { name: '재생' }))
    expect(player.resume).toHaveBeenCalledOnce()
    expect(player.play).toHaveBeenCalledOnce()
  })

  it('진행 시간이 길이를 넘어도 진행 표시를 100%로 제한한다', () => {
    usePlayerStore.setState({
      playlist: [track],
      isPlayerOpen: true,
      progressMs: 200000,
      durationMs: 180000,
    })
    render(<PlayerBar />)
    const progressInput = screen.getByRole('slider', { name: '재생 위치' })
    expect(progressInput.previousElementSibling).toHaveStyle({ width: '100%' })
  })
})
