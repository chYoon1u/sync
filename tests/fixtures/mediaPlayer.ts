import { vi } from 'vitest'
import type { MediaPlayer } from '@/types/player'

export function createTestPlayer() {
  return {
    play: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(),
    seek: vi.fn(),
    setVolume: vi.fn(),
  } satisfies MediaPlayer
}
