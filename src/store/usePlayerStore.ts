import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import type {
  MediaPlayer,
  MediaProgress,
  PlaylistTrack,
  PlayerState,
  RepeatMode,
  SavedPlaylist,
} from '@/types/player'

interface PlayerStore {
  playlist: PlaylistTrack[]
  savedPlaylists: SavedPlaylist[]
  currentIndex: number
  volume: number
  repeatMode: RepeatMode
  isShuffle: boolean

  playerState: PlayerState
  progressMs: number
  durationMs: number
  isPlayerOpen: boolean
  isPlayerMinimized: boolean
  pendingPlayIndex: number | null
  shuffleHistory: string[]
  _player: MediaPlayer | null

  addTrack: (track: Omit<PlaylistTrack, 'id' | 'addedAt'>) => void
  removeTrack: (id: string) => void
  clearPlaylist: () => void
  reorderQueue: (fromIndex: number, toIndex: number) => void
  createSavedPlaylist: (name: string) => boolean
  renameSavedPlaylist: (id: string, name: string) => void
  deleteSavedPlaylist: (id: string) => void
  loadSavedPlaylist: (id: string) => void
  reorderSavedPlaylist: (fromIndex: number, toIndex: number) => void
  reorderSavedPlaylistTrack: (
    playlistId: string,
    fromIndex: number,
    toIndex: number
  ) => void

  setPlayer: (player: MediaPlayer | null) => void
  setPlayerState: (state: PlayerState) => void
  setProgress: (
    ms: number,
    duration: number,
    track?: Pick<MediaProgress, 'mediaId' | 'title' | 'artist'>
  ) => void
  openPlayer: () => void
  minimizePlayer: () => void
  closePlayer: () => void
  playAt: (index: number, positionMs?: number) => void
  togglePlay: () => void
  onTrackEnded: () => void
  playNext: () => void
  playPrev: () => void
  setVolume: (volume: number) => void
  toggleRepeat: () => void
  toggleShuffle: () => void
  seekTo: (ms: number) => void
}

function playbackControls(set: (patch: Partial<PlayerStore>) => void, get: () => PlayerStore) {
  function playAt(index: number, positionMs = 0, shuffleHistory: string[] = []) {
    const { playlist, _player } = get()
    if (!playlist.length) return
    const currentIndex = Math.max(0, Math.min(index, playlist.length - 1))
    const track = playlist[currentIndex]
    set({
      currentIndex,
      playerState: 'loading',
      progressMs: positionMs,
      durationMs: track.durationMs,
      isPlayerOpen: true,
      pendingPlayIndex: _player ? null : currentIndex,
      shuffleHistory,
    })
    _player?.play(track.youtubeId, positionMs)
  }

  function advance(source: 'ended' | 'manual') {
    const { playlist, currentIndex, isShuffle, repeatMode, shuffleHistory } = get()
    if (!playlist.length) return
    if (source === 'ended' && repeatMode === 'track') {
      return playAt(currentIndex, 0, shuffleHistory)
    }

    const wrap = source === 'manual' || repeatMode === 'context'
    if (isShuffle && playlist.length > 1) {
      // 순서를 바꿔도 이미 재생한 곡은 같은 회차에서 다시 뽑지 않는다.
      const played = new Set(shuffleHistory)
      played.add(playlist[currentIndex].id)
      let candidates = playlist.filter(track => !played.has(track.id))
      if (!candidates.length && wrap) {
        played.clear()
        candidates = playlist.filter((_, index) => index !== currentIndex)
      }
      if (candidates.length) {
        const next = candidates[Math.floor(Math.random() * candidates.length)]
        return playAt(playlist.indexOf(next), 0, [...played])
      }
    } else if (currentIndex + 1 < playlist.length || wrap) {
      return playAt((currentIndex + 1) % playlist.length)
    }

    set({ playerState: 'stopped', progressMs: 0, pendingPlayIndex: null, shuffleHistory: [] })
  }

  return {
    playAt,
    playNext: () => advance('manual'),
    onTrackEnded: () => advance('ended'),
    setPlayer: (player: MediaPlayer | null) => {
      set({ _player: player })
      if (!player) return
      const { volume, pendingPlayIndex, progressMs, shuffleHistory } = get()
      player.setVolume(volume)
      if (pendingPlayIndex !== null) playAt(pendingPlayIndex, progressMs, shuffleHistory)
    },
  }
}

export const usePlayerStore = create<PlayerStore>()(
  persist(
    immer((set, get) => ({
      playlist: [],
      savedPlaylists: [],
      currentIndex: 0,
      volume: 70,
      repeatMode: 'off',
      isShuffle: false,

      playerState: 'stopped',
      progressMs: 0,
      durationMs: 0,
      isPlayerOpen: false,
      isPlayerMinimized: false,
      pendingPlayIndex: null,
      shuffleHistory: [],
      _player: null,
      ...playbackControls(set, get),

      addTrack: (track) =>
        set((state) => {
          if (state.playlist.some((item) => item.youtubeId === track.youtubeId)) return
          state.playlist.push({
            ...track,
            id: crypto.randomUUID(),
            addedAt: new Date().toISOString(),
          })
        }),

      removeTrack: (id) => {
        const { playlist, currentIndex, _player } = get()
        const index = playlist.findIndex((track) => track.id === id)
        if (index < 0) return
        if (index === currentIndex) _player?.stop()
        set((state) => {
          state.playlist.splice(index, 1)
          if (index < currentIndex || currentIndex >= state.playlist.length) {
            state.currentIndex = Math.max(0, currentIndex - 1)
          }
          if (index === currentIndex) {
            state.progressMs = 0
            state.durationMs = state.playlist[state.currentIndex]?.durationMs ?? 0
            state.playerState = 'stopped'
            state.pendingPlayIndex = null
            state.shuffleHistory = []
          } else if (state.pendingPlayIndex !== null) {
            state.pendingPlayIndex = state.currentIndex
          }
        })
      },

      clearPlaylist: () => {
        get()._player?.stop()
        set((state) => {
          state.playlist = []
          state.currentIndex = 0
          state.progressMs = 0
          state.durationMs = 0
          state.pendingPlayIndex = null
          state.shuffleHistory = []
          state.playerState = 'stopped'
        })
      },

      reorderQueue: (fromIndex, toIndex) =>
        set((state) => {
          if (
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= state.playlist.length ||
            toIndex >= state.playlist.length
          ) return

          const [track] = state.playlist.splice(fromIndex, 1)
          state.playlist.splice(toIndex, 0, track)

          if (state.currentIndex === fromIndex) state.currentIndex = toIndex
          else if (fromIndex < state.currentIndex && toIndex >= state.currentIndex) {
            state.currentIndex -= 1
          } else if (fromIndex > state.currentIndex && toIndex <= state.currentIndex) {
            state.currentIndex += 1
          }
          if (state.pendingPlayIndex !== null) state.pendingPlayIndex = state.currentIndex
        }),

      createSavedPlaylist: (name) => {
        const trimmedName = name.trim()
        if (!trimmedName || get().playlist.length === 0) return false
        set((state) => {
          const now = new Date().toISOString()
          state.savedPlaylists.push({
            id: crypto.randomUUID(),
            name: trimmedName,
            tracks: state.playlist.map((track) => ({ ...track })),
            createdAt: now,
            updatedAt: now,
          })
        })
        return true
      },

      renameSavedPlaylist: (id, name) =>
        set((state) => {
          const playlist = state.savedPlaylists.find((item) => item.id === id)
          const trimmedName = name.trim()
          if (!playlist || !trimmedName) return
          playlist.name = trimmedName
          playlist.updatedAt = new Date().toISOString()
        }),

      deleteSavedPlaylist: (id) =>
        set((state) => {
          state.savedPlaylists = state.savedPlaylists.filter((item) => item.id !== id)
        }),

      loadSavedPlaylist: (id) => {
        const saved = get().savedPlaylists.find((item) => item.id === id)
        if (!saved) return
        get()._player?.stop()
        set((state) => {
          state.playlist = saved.tracks.map((track) => ({
            ...track,
            id: crypto.randomUUID(),
            addedAt: new Date().toISOString(),
          }))
          state.currentIndex = 0
          state.progressMs = 0
          state.durationMs = state.playlist[0]?.durationMs ?? 0
          state.pendingPlayIndex = null
          state.shuffleHistory = []
          state.playerState = 'stopped'
        })
      },

      reorderSavedPlaylist: (fromIndex, toIndex) =>
        set((state) => {
          if (
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= state.savedPlaylists.length ||
            toIndex >= state.savedPlaylists.length
          ) return
          const [playlist] = state.savedPlaylists.splice(fromIndex, 1)
          state.savedPlaylists.splice(toIndex, 0, playlist)
        }),

      reorderSavedPlaylistTrack: (playlistId, fromIndex, toIndex) =>
        set((state) => {
          const playlist = state.savedPlaylists.find((item) => item.id === playlistId)
          if (
            !playlist ||
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= playlist.tracks.length ||
            toIndex >= playlist.tracks.length
          ) return
          const [track] = playlist.tracks.splice(fromIndex, 1)
          playlist.tracks.splice(toIndex, 0, track)
          playlist.updatedAt = new Date().toISOString()
        }),

      setPlayerState: (playerState) =>
        set((state) => {
          state.playerState = playerState
        }),

      setProgress: (ms, duration, track) =>
        set((state) => {
          const current = state.playlist[state.currentIndex]
          if (track && current?.youtubeId !== track.mediaId) return

          const safeDuration = Math.max(0, duration)
          state.durationMs = safeDuration
          state.progressMs = Math.max(0, Math.min(ms, safeDuration || ms))
          if (!current) return
          if (safeDuration > 0) current.durationMs = safeDuration
          if (track?.title && current.title === 'YouTube 영상') current.title = track.title
          if (track?.artist && current.artist === 'YouTube') current.artist = track.artist
        }),

      openPlayer: () =>
        set((state) => {
          state.isPlayerOpen = true
          state.isPlayerMinimized = false
        }),

      minimizePlayer: () =>
        set((state) => {
          if (state.isPlayerOpen) state.isPlayerMinimized = true
        }),

      closePlayer: () => {
        get()._player?.stop()
        set((state) => {
          state.isPlayerOpen = false
          state.isPlayerMinimized = false
          state.playerState = 'stopped'
          state.progressMs = 0
          state.pendingPlayIndex = null
          state.shuffleHistory = []
          state._player = null
        })
      },

      togglePlay: () => {
        const { _player, playerState, playlist, currentIndex } = get()
        if (!playlist.length) return get().openPlayer()
        if (!_player || playerState === 'stopped' || playerState === 'error') {
          return get().playAt(currentIndex, get().progressMs)
        }
        if (playerState === 'playing') _player.pause()
        else _player.resume()
      },

      playPrev: () => {
        const { playlist, currentIndex } = get()
        if (!playlist.length) return
        const previous = (currentIndex - 1 + playlist.length) % playlist.length
        get().playAt(previous)
      },

      setVolume: (volume) => {
        const safeVolume = Math.max(0, Math.min(100, volume))
        set((state) => {
          state.volume = safeVolume
        })
        get()._player?.setVolume(safeVolume)
      },

      toggleRepeat: () =>
        set((state) => {
          state.repeatMode =
            state.repeatMode === 'off'
              ? 'context'
              : state.repeatMode === 'context'
                ? 'track'
                : 'off'
        }),

      toggleShuffle: () =>
        set((state) => {
          state.isShuffle = !state.isShuffle
          state.shuffleHistory = []
        }),

      seekTo: (ms) => {
        get()._player?.seek(ms)
        set((state) => {
          state.progressMs = ms
        })
      },
    })),
    {
      name: 'youtube-player-store',
      partialize: (state) => ({
        playlist: state.playlist,
        savedPlaylists: state.savedPlaylists,
        currentIndex: state.currentIndex,
        volume: state.volume,
        repeatMode: state.repeatMode,
        isShuffle: state.isShuffle,
      }),
    }
  )
)
