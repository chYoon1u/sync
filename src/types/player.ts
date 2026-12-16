export type PlayerState = 'loading' | 'playing' | 'paused' | 'stopped' | 'error'
export type RepeatMode = 'off' | 'context' | 'track'

export interface PlaylistTrack {
  id: string
  youtubeId: string
  youtubeUrl: string
  title: string
  artist: string
  thumbnail: string
  durationMs: number
  addedAt: string
}

export interface SavedPlaylist {
  id: string
  name: string
  tracks: PlaylistTrack[]
  createdAt: string
  updatedAt: string
}

/** 재생 위치와 길이는 밀리초, 음량은 0~100으로 전달한다. */
export interface MediaPlayer {
  play(mediaId: string, positionMs?: number): void
  pause(): void
  resume(): void
  stop(): void
  seek(positionMs: number): void
  setVolume(volume: number): void
}

export interface MediaProgress {
  mediaId: string
  positionMs: number
  durationMs: number
  title?: string
  artist?: string
}
