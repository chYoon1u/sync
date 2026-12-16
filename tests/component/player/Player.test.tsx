import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PlayerView } from '@/components/player/PlayerView'
import { usePlayerStore } from '@/store/usePlayerStore'

beforeEach(() => {
  usePlayerStore.setState({
    playlist: [],
    currentIndex: 0,
    isPlayerOpen: true,
    isPlayerMinimized: false,
    _player: null,
  })
})

describe('PlayerView', () => {
  it('YouTube iframe 영역과 창 제어를 표시한다', () => {
    render(<PlayerView />)
    expect(screen.getByLabelText('YouTube 플레이어')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'YouTube 창 최소화' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'YouTube 창 완전히 닫기' })).toBeInTheDocument()
  })

  it('YouTube 추가 버튼으로 검색/추가 모달을 연다', async () => {
    const user = userEvent.setup()
    render(<PlayerView />)
    await user.click(screen.getByRole('button', { name: 'YouTube 추가' }))
    expect(screen.getByPlaceholderText('곡명, 아티스트, 영상 제목 검색')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'YouTube 검색 및 추가' })).toBeInTheDocument()
  })

  it('플레이리스트 버튼으로 목록 팝업을 연다', async () => {
    const user = userEvent.setup()
    render(<PlayerView />)
    await user.click(screen.getByRole('button', { name: '재생 목록' }))
    expect(
      screen.getByRole('dialog', { name: '재생 목록 및 저장 플레이리스트' })
    ).toBeInTheDocument()
  })
})
