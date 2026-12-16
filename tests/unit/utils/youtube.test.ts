import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createYouTubeTrack,
  extractYouTubeVideoId,
  parseYouTubeDuration,
  searchYouTubeVideos,
  youtubeThumbnail,
} from '@/services/youtube'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('extractYouTubeVideoId', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?t=20', 'dQw4w9WgXcQ'],
    ['https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
  ])('%s에서 영상 ID를 추출한다', (input, expected) => {
    expect(extractYouTubeVideoId(input)).toBe(expected)
  })

  it('YouTube URL이 아니면 null을 반환한다', () => {
    expect(extractYouTubeVideoId('https://example.com/video')).toBeNull()
  })
})

describe('createYouTubeTrack', () => {
  it('재생 목록 트랙을 생성한다', () => {
    expect(
      createYouTubeTrack('https://youtu.be/dQw4w9WgXcQ', 'Test Song', 'Test Artist')
    ).toEqual({
      youtubeId: 'dQw4w9WgXcQ',
      youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'Test Song',
      artist: 'Test Artist',
      thumbnail: youtubeThumbnail('dQw4w9WgXcQ'),
      durationMs: 0,
    })
  })
})

describe('parseYouTubeDuration', () => {
  it.each([
    ['PT3M15S', 195000],
    ['PT1H2M3S', 3723000],
    ['PT45S', 45000],
  ])('%s를 ms로 변환한다', (input, expected) => {
    expect(parseYouTubeDuration(input)).toBe(expected)
  })
})

describe('searchYouTubeVideos', () => {
  it('YouTube 검색 결과를 재생 가능한 트랙 정보로 변환한다', async () => {
    vi.stubEnv('VITE_YOUTUBE_API_KEY', 'test-key')
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [
            {
              id: { videoId: 'dQw4w9WgXcQ' },
              snippet: {
                title: 'Test Song',
                channelTitle: 'Test Channel',
                thumbnails: { high: { url: 'https://example.com/thumb.jpg' } },
              },
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          items: [
            {
              id: 'dQw4w9WgXcQ',
              contentDetails: { duration: 'PT3M15S' },
            },
          ],
        }),
      })
    vi.stubGlobal('fetch', fetchMock)

    await expect(searchYouTubeVideos('test song')).resolves.toEqual([
      {
        youtubeId: 'dQw4w9WgXcQ',
        youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Test Song',
        artist: 'Test Channel',
        thumbnail: 'https://example.com/thumb.jpg',
        durationMs: 195000,
      },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0][0]).toContain('q=test+song')
  })

  it('API 키가 없으면 명확한 오류를 반환한다', async () => {
    vi.stubEnv('VITE_YOUTUBE_API_KEY', '')
    await expect(searchYouTubeVideos('test')).rejects.toThrow('VITE_YOUTUBE_API_KEY')
  })
})
