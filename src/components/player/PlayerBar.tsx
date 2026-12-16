import { usePlayerStore } from '@/store/usePlayerStore'

function msToTime(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function PlayerBar() {
  const {
    playlist,
    currentIndex,
    playerState,
    volume,
    repeatMode,
    isShuffle,
    progressMs,
    durationMs,
    isPlayerOpen,
    isPlayerMinimized,
    openPlayer,
    togglePlay,
    playNext,
    playPrev,
    setVolume,
    toggleRepeat,
    toggleShuffle,
    seekTo,
  } = usePlayerStore()

  const currentTrack = playlist[currentIndex] ?? null
  const safeProgressMs = Math.max(0, Math.min(progressMs, durationMs || progressMs))
  const progress =
    durationMs > 0 ? Math.max(0, Math.min(100, (safeProgressMs / durationMs) * 100)) : 0

  if (!isPlayerOpen) return null

  return (
    <div
      className="w-full shrink-0 border-t border-zinc-100 bg-white dark:border-zinc-800 dark:bg-zinc-900"
      data-testid="player-bar"
    >
      <div className="playerbar-inner grid h-24 w-full grid-cols-[minmax(0,240px)_minmax(0,1fr)_minmax(0,160px)] items-center gap-4 px-4">
        <button
          type="button"
          onClick={openPlayer}
          className="playerbar-track flex min-w-0 items-center gap-3 text-left"
          title={isPlayerMinimized ? 'YouTube 창 다시 열기' : 'YouTube 창 보기'}
        >
          {currentTrack ? (
            <>
              <img
                src={currentTrack.thumbnail}
                alt=""
                className="h-12 w-12 rounded-xl bg-zinc-200 object-cover shadow-sm dark:bg-zinc-700"
              />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">
                  {currentTrack.title}
                </p>
                <p role="status" className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                  {playerState === 'loading' ? '재생 준비 중…'
                    : playerState === 'error' ? '재생 실패 · 다시 시도하세요'
                      : currentTrack.artist}
                </p>
              </div>
            </>
          ) : (
            <>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-500 dark:bg-red-950/30">
                ▶
              </div>
              <div className="min-w-0">
                <p className="text-sm text-zinc-500">YouTube 영상을 추가하세요</p>
                <p className="text-[10px] text-zinc-400">클릭하여 창 열기</p>
              </div>
            </>
          )}
        </button>

        <div className="playerbar-controls flex min-w-0 flex-col items-center gap-2">
          <div className="flex items-center gap-4">
            <button
              onClick={toggleShuffle}
              className={`rounded-lg p-1.5 ${
                isShuffle ? 'accent-text' : 'text-zinc-400 hover:text-zinc-700'
              }`}
              aria-label="셔플"
            >
              <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
                <path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z" />
              </svg>
            </button>
            <button
              onClick={playPrev}
              disabled={!currentTrack}
              className="rounded-xl p-2 text-zinc-600 disabled:opacity-30 dark:text-zinc-300"
              aria-label="이전 곡"
            >
              <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" />
              </svg>
            </button>
            <button
              onClick={togglePlay}
              disabled={!currentTrack}
              className="accent-bg accent-bg-hover flex h-10 w-10 items-center justify-center rounded-full text-white shadow-md disabled:opacity-30"
              aria-label={playerState === 'playing' ? '일시정지' : '재생'}
            >
              {playerState === 'playing' ? (
                <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                </svg>
              ) : (
                <svg className="h-5 w-5 translate-x-0.5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>
            <button
              onClick={playNext}
              disabled={!currentTrack}
              className="rounded-xl p-2 text-zinc-600 disabled:opacity-30 dark:text-zinc-300"
              aria-label="다음 곡"
            >
              <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M6 18l8.5-6L6 6v12zm10-12h2v12h-2z" />
              </svg>
            </button>
            <button
              onClick={toggleRepeat}
              className={`relative rounded-lg p-1.5 ${
                repeatMode !== 'off' ? 'accent-text' : 'text-zinc-400 hover:text-zinc-700'
              }`}
              aria-label={
                repeatMode === 'off'
                  ? '반복 꺼짐'
                  : repeatMode === 'context'
                    ? '목록 반복'
                    : '한 곡 반복'
              }
            >
              <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
                <path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z" />
              </svg>
              {repeatMode === 'track' && <span className="absolute text-[8px] font-bold">1</span>}
            </button>
          </div>

          <div className="flex w-full items-center gap-3">
            <span className="w-10 text-right text-xs tabular-nums text-zinc-400">
              {msToTime(safeProgressMs)}
            </span>
            <div className="group relative h-1.5 flex-1">
              <div className="absolute inset-0 rounded-full bg-zinc-200 dark:bg-zinc-700" />
              <div
                className="accent-bg absolute inset-y-0 left-0 rounded-full"
                style={{ width: `${progress}%` }}
              />
              <input
                type="range"
                min={0}
                max={durationMs || 100}
                value={safeProgressMs}
                onChange={(event) => seekTo(Number(event.target.value))}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                aria-label="재생 위치"
              />
            </div>
            <span className="w-10 text-xs tabular-nums text-zinc-400">
              {msToTime(durationMs)}
            </span>
          </div>
        </div>

        <div className="playerbar-volume flex w-full max-w-40 items-center gap-2 justify-self-end">
          <button
            onClick={() => setVolume(volume === 0 ? 70 : 0)}
            className="shrink-0 text-zinc-400 hover:text-zinc-700"
            aria-label={volume === 0 ? '음소거 해제' : '음소거'}
          >
            {volume === 0 ? '×' : '♪'}
          </button>
          <div className="group relative h-1 flex-1">
            <div className="absolute inset-0 rounded-full bg-zinc-200 dark:bg-zinc-700" />
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-zinc-400 group-hover:bg-[var(--accent)]"
              style={{ width: `${volume}%` }}
            />
            <input
              type="range"
              min={0}
              max={100}
              value={volume}
              onChange={(event) => setVolume(Number(event.target.value))}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              aria-label="볼륨"
            />
          </div>
          <span className="w-7 text-xs tabular-nums text-zinc-400">{volume}</span>
        </div>
      </div>
    </div>
  )
}
