import { useEffect, useRef, useState } from 'react'
import { usePlayerStore } from '@/store/usePlayerStore'
import { PlaylistPanel } from './PlaylistPanel'
import { SearchPanel } from './SearchPanel'
import { YouTubePlayerFrame } from './YouTubePlayerFrame'

export function PlayerView() {
  const [isPlaylistOpen, setPlaylistOpen] = useState(false)
  const [isAddOpen, setAddOpen] = useState(false)
  const playlistPopoverRef = useRef<HTMLDivElement>(null)
  const { playlist, currentIndex, minimizePlayer, closePlayer } = usePlayerStore()
  const currentTrack = playlist[currentIndex] ?? null

  useEffect(() => {
    const closePopover = (event: MouseEvent) => {
      if (!playlistPopoverRef.current?.contains(event.target as Node)) setPlaylistOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPlaylistOpen(false)
        setAddOpen(false)
      }
    }
    document.addEventListener('mousedown', closePopover)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closePopover)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [])

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-zinc-200 px-4 dark:border-zinc-700">
        <div className="min-w-0">
          <h2 className="mb-0! truncate text-sm! leading-5! font-semibold text-zinc-800 dark:text-zinc-100">
            {currentTrack?.title ?? 'YouTube 음악'}
          </h2>
          {currentTrack && (
            <p className="truncate text-[10px] text-zinc-400">{currentTrack.artist}</p>
          )}
        </div>
        <div className="ml-3 flex items-center gap-1">
          <button
            onClick={minimizePlayer}
            className="rounded-lg px-2 py-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-700"
            aria-label="YouTube 창 최소화"
            title="최소화해도 음악은 계속 재생됩니다"
          >
            —
          </button>
          <button
            onClick={closePlayer}
            className="rounded-lg px-2 py-1 text-zinc-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/30"
            aria-label="YouTube 창 완전히 닫기"
            title="닫으면 재생이 종료됩니다"
          >
            ×
          </button>
        </div>
      </div>

      <div className="aspect-video w-full shrink-0 bg-black">
        <YouTubePlayerFrame />
      </div>

      <div className="flex min-h-0 flex-1 flex-col justify-center gap-3 p-4">
        <p className="text-center text-[10px] text-zinc-400">
          최소화해도 재생은 유지되며, 완전히 닫을 때만 종료됩니다.
        </p>
        <div className="flex gap-2">
          <div ref={playlistPopoverRef} className="relative flex-1">
            <button
              onClick={() => setPlaylistOpen((open) => !open)}
              aria-expanded={isPlaylistOpen}
              aria-haspopup="dialog"
              className="w-full rounded-xl border border-zinc-200 px-3 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              재생 목록 {playlist.length > 0 ? `(${playlist.length})` : ''}
            </button>
            {isPlaylistOpen && (
              <div
                role="dialog"
                aria-label="재생 목록 및 저장 플레이리스트"
                className="fixed right-4 top-14 z-[70] h-96 w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-zinc-200 bg-white p-4 shadow-2xl dark:border-zinc-700 dark:bg-zinc-800"
              >
                <PlaylistPanel />
              </div>
            )}
          </div>
          <button
            onClick={() => {
              setPlaylistOpen(false)
              setAddOpen(true)
            }}
            className="accent-bg accent-bg-hover flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold text-white"
          >
            YouTube 추가
          </button>
        </div>
      </div>

      {isAddOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-zinc-950/45 p-8 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAddOpen(false)
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-track-title"
            className="flex h-[560px] w-[720px] flex-col rounded-3xl border border-white/60 bg-white p-6 shadow-2xl dark:border-zinc-700 dark:bg-zinc-800"
          >
            <div className="mb-5 flex items-start justify-between">
              <div>
                <h3 id="add-track-title" className="text-lg font-semibold">
                  YouTube 검색 및 추가
                </h3>
                <p className="mt-1 text-[10px] text-zinc-400">
                  YouTube Data API 검색 결과를 재생 목록에 추가하고 바로 재생할 수 있습니다.
                </p>
              </div>
              <button
                onClick={() => setAddOpen(false)}
                className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-700"
                aria-label="추가 창 닫기"
              >
                ×
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <SearchPanel onTrackAdded={() => setAddOpen(false)} />
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
