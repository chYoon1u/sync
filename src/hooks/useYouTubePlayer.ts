import { useEffect } from 'react'
import { YouTubePlayerAdapter } from '@/services/YouTubePlayerAdapter'
import { usePlayerStore } from '@/store/usePlayerStore'
import { getWorkspaceSignal } from '@/store/workspace'

export function useYouTubePlayer(containerRef: React.RefObject<HTMLDivElement | null>) {
  // 첫 영상이 정해진 뒤 연결한다. SDK 로드 실패 시 다음 재생 요청으로 다시 연결한다.
  const enabled = usePlayerStore((state) =>
    state.playlist.length > 0 && (state._player !== null || state.playerState !== 'error')
  )

  useEffect(() => {
    if (!enabled || !containerRef.current) return
    const workspace = getWorkspaceSignal()
    const { playlist, currentIndex, setPlayer, setPlayerState, setProgress, onTrackEnded } =
      usePlayerStore.getState()
    const track = playlist[currentIndex]
    const unmount = YouTubePlayerAdapter.mount(containerRef.current, track?.youtubeId, {
      onReady: setPlayer,
      onStateChange: setPlayerState,
      onProgress: ({ positionMs, durationMs, ...track }) => setProgress(positionMs, durationMs, track),
      onEnded: onTrackEnded,
    }, workspace)

    return () => {
      unmount()
      if (!workspace.aborted) setPlayer(null)
    }
  }, [containerRef, enabled])
}
