import { useRef } from 'react'
import { useYouTubePlayer } from '@/hooks/useYouTubePlayer'

export function YouTubePlayerFrame() {
  const containerRef = useRef<HTMLDivElement>(null)
  useYouTubePlayer(containerRef)

  return (
    <div
      ref={containerRef}
      className="h-full w-full bg-black"
      data-testid="youtube-player-frame"
      aria-label="YouTube 플레이어"
    />
  )
}
