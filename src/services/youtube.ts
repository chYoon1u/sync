import type { PlaylistTrack } from '@/types/player'

const YOUTUBE_ID_PATTERN = /^[\w-]{11}$/
const YOUTUBE_API_BASE_URL = 'https://www.googleapis.com/youtube/v3'

interface YouTubeSearchItem {
  id: { videoId?: string }
  snippet: {
    title: string
    channelTitle: string
    thumbnails?: {
      default?: { url: string }
      medium?: { url: string }
      high?: { url: string }
    }
  }
}

interface YouTubeVideoItem {
  id: string
  contentDetails?: {
    duration?: string
  }
}

interface YouTubeSearchResponse {
  items?: YouTubeSearchItem[]
  error?: {
    message?: string
  }
}

interface YouTubeVideosResponse {
  items?: YouTubeVideoItem[]
}

export interface YouTubeSearchResult {
  youtubeId: string
  youtubeUrl: string
  title: string
  artist: string
  thumbnail: string
  durationMs: number
}

export function extractYouTubeVideoId(input: string): string | null {
  const value = input.trim()
  if (YOUTUBE_ID_PATTERN.test(value)) return value

  try {
    const url = new URL(value)
    const host = url.hostname.replace(/^www\./, '')

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0]
      return id && YOUTUBE_ID_PATTERN.test(id) ? id : null
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const pathParts = url.pathname.split('/').filter(Boolean)
      const id =
        url.searchParams.get('v') ??
        (['embed', 'shorts', 'live'].includes(pathParts[0]) ? pathParts[1] : null)
      return id && YOUTUBE_ID_PATTERN.test(id) ? id : null
    }
  } catch {
    return null
  }

  return null
}

export function youtubeThumbnail(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
}

export function parseYouTubeDuration(duration: string | undefined): number {
  if (!duration) return 0

  const match = duration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/)
  if (!match) return 0

  const [, hours = '0', minutes = '0', seconds = '0'] = match
  return (
    (Number(hours) * 60 * 60 + Number(minutes) * 60 + Number(seconds)) * 1000
  )
}

export function createYouTubeTrack(
  input: string,
  title?: string,
  artist?: string
): Omit<PlaylistTrack, 'id' | 'addedAt'> | null {
  const youtubeId = extractYouTubeVideoId(input)
  if (!youtubeId) return null

  return {
    youtubeId,
    youtubeUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
    title: title?.trim() || 'YouTube 영상',
    artist: artist?.trim() || 'YouTube',
    thumbnail: youtubeThumbnail(youtubeId),
    durationMs: 0,
  }
}

export function createYouTubeTrackFromSearchResult(
  result: YouTubeSearchResult
): Omit<PlaylistTrack, 'id' | 'addedAt'> {
  return { ...result }
}

export async function searchYouTubeVideos(
  query: string,
  maxResults = 8
): Promise<YouTubeSearchResult[]> {
  const apiKey = import.meta.env.VITE_YOUTUBE_API_KEY
  const keyword = query.trim()

  if (!apiKey) {
    throw new Error('YouTube API 키가 설정되지 않았습니다. .env.local에 VITE_YOUTUBE_API_KEY를 추가하세요.')
  }

  if (!keyword) return []

  const searchParams = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    videoCategoryId: '10',
    maxResults: String(maxResults),
    q: keyword,
    key: apiKey,
  })
  const searchResponse = await fetch(`${YOUTUBE_API_BASE_URL}/search?${searchParams}`)
  const searchData = (await searchResponse.json()) as YouTubeSearchResponse

  if (!searchResponse.ok) {
    throw new Error(searchData.error?.message ?? 'YouTube 검색 요청에 실패했습니다.')
  }

  const videos =
    searchData.items
      ?.map((item) => {
        const youtubeId = item.id.videoId
        if (!youtubeId) return null
        return {
          youtubeId,
          youtubeUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
          title: item.snippet.title,
          artist: item.snippet.channelTitle,
          thumbnail:
            item.snippet.thumbnails?.high?.url ??
            item.snippet.thumbnails?.medium?.url ??
            item.snippet.thumbnails?.default?.url ??
            youtubeThumbnail(youtubeId),
          durationMs: 0,
        }
      })
      .filter((item): item is YouTubeSearchResult => item !== null) ?? []

  if (videos.length === 0) return []

  const videoParams = new URLSearchParams({
    part: 'contentDetails',
    id: videos.map((video) => video.youtubeId).join(','),
    key: apiKey,
  })
  const videoResponse = await fetch(`${YOUTUBE_API_BASE_URL}/videos?${videoParams}`)
  if (!videoResponse.ok) return videos

  const videoData = (await videoResponse.json()) as YouTubeVideosResponse
  const durationById = new Map(
    videoData.items?.map((item) => [item.id, parseYouTubeDuration(item.contentDetails?.duration)])
  )

  return videos.map((video) => ({
    ...video,
    durationMs: durationById.get(video.youtubeId) ?? 0,
  }))
}
