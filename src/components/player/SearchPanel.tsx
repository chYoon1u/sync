import { useState } from 'react'
import {
  createYouTubeTrack,
  createYouTubeTrackFromSearchResult,
  searchYouTubeVideos,
  type YouTubeSearchResult,
} from '@/services/youtube'
import { usePlayerStore } from '@/store/usePlayerStore'

interface SearchPanelProps {
  onTrackAdded?: () => void
}

export function SearchPanel({ onTrackAdded }: SearchPanelProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<YouTubeSearchResult[]>([])
  const [isSearching, setSearching] = useState(false)
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { addTrack, playAt, playlist } = usePlayerStore()

  const addTrackToPlaylist = (
    track: ReturnType<typeof createYouTubeTrackFromSearchResult>,
    playNow: boolean
  ) => {
    addTrack(track)
    const index = usePlayerStore.getState().playlist.findIndex(
      (item) => item.youtubeId === track.youtubeId
    )
    if (playNow && index !== -1) playAt(index)
    onTrackAdded?.()
  }

  const search = async () => {
    const keyword = query.trim()
    if (!keyword) {
      setError('검색어를 입력해 주세요.')
      return
    }

    setSearching(true)
    setError(null)
    try {
      const nextResults = await searchYouTubeVideos(keyword)
      setResults(nextResults)
      if (nextResults.length === 0) setError('검색 결과가 없습니다.')
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'YouTube 검색에 실패했습니다.')
    } finally {
      setSearching(false)
    }
  }

  const addUrl = (playNow: boolean) => {
    const track = createYouTubeTrack(url)
    if (!track) {
      setError('올바른 YouTube 영상 URL을 입력해 주세요.')
      return
    }

    addTrackToPlaylist(track, playNow)
    setError(null)
    setUrl('')
  }

  return (
    <div className="flex h-full flex-col gap-4">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void search()
        }}
      >
        <label className="min-w-0 flex-1 space-y-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300">
          YouTube 검색
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setError(null)
            }}
            placeholder="곡명, 아티스트, 영상 제목 검색"
            className="accent-focus w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-800 outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
            autoFocus
          />
        </label>
        <button
          type="submit"
          disabled={isSearching}
          className="accent-bg accent-bg-hover mt-5 rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSearching ? '검색 중' : '검색'}
        </button>
      </form>

      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}

      <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-zinc-100 dark:border-zinc-700">
        {results.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-xs leading-5 text-zinc-400">
            YouTube Data API 키가 설정되어 있으면 앱 내부에서 검색 결과를 불러옵니다.
            <br />
            아래 URL 입력은 검색 없이 바로 추가할 때 사용합니다.
          </div>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-700">
            {results.map((result) => {
              const isAdded = playlist.some((track) => track.youtubeId === result.youtubeId)
              return (
                <li key={result.youtubeId} className="flex gap-3 p-3">
                  <img
                    src={result.thumbnail}
                    alt=""
                    className="h-16 w-24 rounded-lg object-cover"
                    loading="lazy"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                      {result.title}
                    </p>
                    <p className="mt-1 truncate text-xs text-zinc-400">{result.artist}</p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        addTrackToPlaylist(createYouTubeTrackFromSearchResult(result), false)
                      }
                      disabled={isAdded}
                      className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600"
                    >
                      {isAdded ? '추가됨' : '추가'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        addTrackToPlaylist(createYouTubeTrackFromSearchResult(result), true)
                      }
                      className="accent-bg accent-bg-hover rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      바로 재생
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="flex gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-700">
        <input
          type="url"
          value={url}
          onChange={(event) => {
            setUrl(event.target.value)
            setError(null)
          }}
          placeholder="YouTube URL 직접 추가"
          className="accent-focus min-w-0 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm outline-none dark:border-zinc-600 dark:bg-zinc-900"
        />
        <button
          type="button"
          onClick={() => addUrl(false)}
          className="rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-medium dark:border-zinc-600"
        >
          추가
        </button>
        <button
          type="button"
          onClick={() => addUrl(true)}
          className="accent-bg accent-bg-hover rounded-xl px-4 py-2.5 text-sm font-semibold text-white"
        >
          바로 재생
        </button>
      </div>

      {playlist.length > 0 && (
        <p className="text-right text-[10px] text-zinc-400">현재 재생 목록 {playlist.length}곡</p>
      )}
    </div>
  )
}
