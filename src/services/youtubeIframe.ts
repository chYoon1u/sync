// IFrame API에서 사용하는 부분만 선언한다. 앱의 재생 계약과 분리한다.
export interface YouTubePlayer {
  destroy(): void
  getCurrentTime(): number
  getDuration(): number
  getVideoData(): { title?: string; author?: string; video_id?: string }
  loadVideoById(videoId: string, startSeconds: number): void
  pauseVideo(): void
  playVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  setVolume(volume: number): void
  stopVideo(): void
}

export interface YouTubePlayerOptions {
  width: string
  height: string
  videoId?: string
  playerVars: Record<string, number>
  events: {
    onReady(event: { target: YouTubePlayer }): void
    onStateChange(event: { data: number }): void
    onAutoplayBlocked(): void
    onError(): void
  }
}

interface YouTubeAPI {
  Player: new (element: HTMLElement, options: YouTubePlayerOptions) => YouTubePlayer
  PlayerState: { ENDED: number; PLAYING: number; PAUSED: number }
}

declare global {
  interface Window {
    YT?: YouTubeAPI
    onYouTubeIframeAPIReady?: () => void
  }
}

const apiUrl = 'https://www.youtube.com/iframe_api'
let apiPromise: Promise<YouTubeAPI> | null = null

export function loadYouTubeIframeAPI(): Promise<YouTubeAPI> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (apiPromise) return apiPromise

  apiPromise = new Promise((resolve, reject) => {
    const previousReady = window.onYouTubeIframeAPIReady
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${apiUrl}"]`)
    const script = existing ?? document.createElement('script')

    function cleanup() {
      script.removeEventListener('error', fail)
      window.onYouTubeIframeAPIReady = previousReady
    }
    function fail() {
      cleanup()
      script.remove()
      apiPromise = null
      reject(new Error('YouTube 플레이어를 불러오지 못했습니다.'))
    }
    window.onYouTubeIframeAPIReady = () => {
      if (window.YT?.Player) {
        cleanup()
        resolve(window.YT)
      } else {
        fail()
      }
      previousReady?.()
    }
    script.addEventListener('error', fail)
    if (!existing) {
      script.src = apiUrl
      script.async = true
      document.head.appendChild(script)
    }
  })
  return apiPromise
}
