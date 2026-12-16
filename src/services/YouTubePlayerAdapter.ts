import type { MediaPlayer, MediaProgress, PlayerState } from '@/types/player'
import { loadYouTubeIframeAPI, type YouTubePlayer } from './youtubeIframe'

interface PlayerEvents {
  onReady(player: MediaPlayer): void
  onStateChange(state: PlayerState): void
  onProgress(progress: MediaProgress): void
  onEnded(): void
}

export class YouTubePlayerAdapter implements MediaPlayer {
  private readonly sdk: YouTubePlayer
  private mediaId?: string
  private timer?: number

  constructor(sdk: YouTubePlayer, mediaId?: string) {
    this.sdk = sdk
    this.mediaId = mediaId
  }

  play(mediaId: string, positionMs = 0) {
    this.stopPolling()
    this.mediaId = mediaId
    this.sdk.loadVideoById(mediaId, positionMs / 1000)
  }

  pause() {
    this.sdk.pauseVideo()
  }

  resume() {
    this.sdk.playVideo()
  }

  stop() {
    this.stopPolling()
    // stopVideo도 ENDED를 보낼 수 있으므로 다음 곡으로 넘어가지 않게 한다.
    this.mediaId = undefined
    this.sdk.stopVideo()
  }

  seek(positionMs: number) {
    this.sdk.seekTo(positionMs / 1000, true)
  }

  setVolume(volume: number) {
    this.sdk.setVolume(volume)
  }

  private stopPolling() {
    window.clearInterval(this.timer)
    this.timer = undefined
  }

  private progress(): MediaProgress | undefined {
    if (!this.mediaId) return
    const data = this.sdk.getVideoData()
    if (data.video_id && data.video_id !== this.mediaId) return
    return {
      mediaId: this.mediaId,
      positionMs: Math.round(this.sdk.getCurrentTime() * 1000),
      durationMs: Math.round(this.sdk.getDuration() * 1000),
      title: data.title,
      artist: data.author,
    }
  }

  static mount(
    host: HTMLElement,
    initialMediaId: string | undefined,
    events: PlayerEvents,
    signal: AbortSignal
  ): () => void {
    let disposed = false
    let sdk: YouTubePlayer | undefined
    let adapter: YouTubePlayerAdapter | undefined
    const active = () => !disposed && !signal.aborted

    const fail = () => {
      if (!active()) return
      adapter?.stopPolling()
      events.onStateChange('error')
    }

    void loadYouTubeIframeAPI().then(({ Player, PlayerState }) => {
      if (!active()) return
      // IFrame API가 교체하는 요소와 React가 소유하는 컨테이너를 분리한다.
      const target = document.createElement('div')
      host.appendChild(target)
      sdk = new Player(target, {
        width: '100%',
        height: '100%',
        videoId: initialMediaId,
        playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1, rel: 0 },
        events: {
          onReady: ({ target }) => {
            if (!active() || adapter) return
            adapter = new YouTubePlayerAdapter(target, initialMediaId)
            events.onReady(adapter)
          },
          onStateChange: ({ data }) => {
            if (!active() || !adapter) return
            const current = adapter.progress()
            if (!current) return
            adapter.stopPolling()
            if (data === PlayerState.ENDED) {
              // 다음 play 전까지 늦게 도착한 종료·일시정지 이벤트를 무시한다.
              adapter.mediaId = undefined
              events.onEnded()
            } else if (data === PlayerState.PLAYING || data === PlayerState.PAUSED) {
              const playing = data === PlayerState.PLAYING
              events.onStateChange(playing ? 'playing' : 'paused')
              events.onProgress(current)
              if (playing) {
                adapter.timer = window.setInterval(() => {
                  if (!active()) return
                  const progress = adapter?.progress()
                  if (progress) events.onProgress(progress)
                }, 500)
              }
            }
          },
          onAutoplayBlocked: () => {
            if (!active()) return
            adapter?.stopPolling()
            events.onStateChange('paused')
          },
          onError: fail,
        },
      })
    }).catch(fail)

    return () => {
      disposed = true
      adapter?.stopPolling()
      sdk?.destroy()
      host.replaceChildren()
    }
  }
}
