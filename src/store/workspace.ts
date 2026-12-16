import type { Mutate, StoreApi } from 'zustand'
import { useCalendarStore } from './useCalendarStore'
import { usePlayerStore } from './usePlayerStore'
import { useTimeTrackerStore } from './useTimeTrackerStore'
import { useTimerStore } from './useTimerStore'
import { useTodoStore } from './useTodoStore'

// 기존 키는 게스트 전용이다. 계정 ID는 서버 세션에서 받은 값만 사용한다.
function bindWorkspace<T, Saved>(
  store: Mutate<StoreApi<T>, [['zustand/persist', Saved]]>,
  preferencesOnly?: (saved: Saved) => Saved,
) {
  const { persist } = store
  const initial = persist?.getOptions()
  const guestKey = initial?.name

  return (userId: string | null) => {
    const storage = persist?.getOptions().storage
    if (!guestKey || !storage) {
      store.setState(store.getInitialState(), true)
      return
    }

    // persist의 setState는 즉시 저장한다. 초기화 중에는 양쪽 저장본 모두 보존한다.
    persist.setOptions({ storage: { ...storage, setItem: () => undefined } })
    store.setState(store.getInitialState(), true)
    // 이전 저장본과 계정별 오프라인 캐시는 설정 저장소와 분리한다.
    const key = preferencesOnly ? `prefs:${guestKey}` : guestKey
    const partialize = initial.partialize
    persist.setOptions({
      name: userId === null ? guestKey : `sync:${userId}:${key}`,
      storage,
      partialize: userId && preferencesOnly && partialize
        ? (state) => preferencesOnly(partialize(state))
        : partialize,
    })
    // localStorage와 기존 migrate는 동기식이다. 손상된 저장본도 이전 계정 상태를 남기지 않는다.
    void persist.rehydrate()
  }
}

const restoreStores = [
  bindWorkspace(useTodoStore, (saved) => ({ ...saved, todos: [] })),
  bindWorkspace(useCalendarStore, (saved) => ({ ...saved, events: [] })),
  bindWorkspace(useTimeTrackerStore),
  bindWorkspace(useTimerStore),
  bindWorkspace(usePlayerStore),
]

let activeUserId: string | null = null
let lifetime = new AbortController()

// 이전 계정에서 시작한 권한 요청과 외부 플레이어 콜백은 전환 즉시 무효화한다.
export function getWorkspaceSignal(): AbortSignal {
  return lifetime.signal
}

export function switchWorkspace(userId: string | null): void {
  if (activeUserId === userId) return

  lifetime.abort()
  lifetime = new AbortController()
  try {
    usePlayerStore.getState()._player?.stop()
  } catch {
    // 이미 제거된 iframe이 계정 전환을 막지 않도록 한다.
  }
  for (const restore of restoreStores) restore(userId)
  activeUserId = userId
}
