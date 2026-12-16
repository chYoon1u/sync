import { create } from 'zustand'
import { getSession, loginLocal, logout, type SessionUser } from '@/services/session'
import { switchWorkspace } from '@/store/workspace'

// Only a tab that already held a verified session may reopen its cache offline.
// The shared marker invalidates suspended tabs on sign-out or account switch.
const tabKey = 'sync:verified-tab'
const accountKey = 'sync:active-account'

function resumeTab(): SessionUser | null {
  try {
    const user = JSON.parse(sessionStorage.getItem(tabKey) ?? 'null')
    if (user?.id && user.id === localStorage.getItem(accountKey)) return user
  } catch {
    // A damaged tab hint is never sufficient to open a workspace.
  }
  return null
}

interface SessionStore {
  user: SessionUser | null
  ready: boolean
  changing: boolean
  error: string | null
  refresh: (rejected?: boolean) => Promise<void>
  signInLocal: (account: 'a' | 'b') => Promise<void>
  signOut: () => Promise<void>
  clearError: () => void
}

export const useSessionStore = create<SessionStore>((set, get) => {
  let pendingRead: AbortController | undefined

  function applySession(user: SessionUser | null, error: string | null = null, verified = true) {
    if (verified) {
      try {
        if (user) {
          localStorage.setItem(accountKey, user.id)
          sessionStorage.setItem(tabKey, JSON.stringify(user))
        } else {
          sessionStorage.removeItem(tabKey)
          localStorage.removeItem(accountKey)
        }
      } catch {
        // Even when storage is full, the verified server session takes precedence.
        try { sessionStorage.removeItem(tabKey) } catch { /* unavailable */ }
      }
    }
    const previous = get()
    if (!previous.ready || previous.user?.id !== user?.id) {
      switchWorkspace(user?.id ?? null)
    }
    set({ user, ready: true, changing: false, error })
  }

  async function readSession(actionError?: string) {
    // 계정 전환 전의 늦은 /api/me 응답이 새 작업 공간을 덮어쓰지 않도록 한다.
    pendingRead?.abort()
    const controller = new AbortController()
    pendingRead = controller
    let user: SessionUser | null
    try {
      user = await getSession(controller.signal)
    } catch {
      if (controller.signal.aborted) return
      applySession(resumeTab(), actionError ?? get().error, false)
      return
    }
    if (controller.signal.aborted) return
    const expired = get().user && !user && !actionError
    const message = user?.id === get().user?.id ? actionError ?? get().error : null
    applySession(user, expired ? '세션이 만료되었습니다. 다시 로그인해 주세요.' : message)
  }

  async function changeSession(action: () => Promise<SessionUser | null>, message: string) {
    if (get().changing) return
    pendingRead?.abort()
    set({ changing: true, error: null })
    let user: SessionUser | null
    try {
      user = await action()
    } catch {
      // POST 응답을 받지 못한 경우에도 실제 서버 세션을 다시 확인한다.
      return readSession(message)
    }
    applySession(user)
  }

  return {
    user: null,
    ready: false,
    changing: false,
    error: null,
    refresh: async (rejected) => {
      if (get().changing) return
      if (rejected) applySession(null, '세션이 만료되었습니다. 다시 로그인해 주세요.')
      await readSession()
    },
    signInLocal: (account) =>
      changeSession(() => loginLocal(account), '시험 계정 로그인에 실패했습니다. 다시 시도해 주세요.'),
    signOut: () => changeSession(logout, '로그아웃에 실패했습니다. 다시 시도해 주세요.'),
    clearError: () => set({ error: null }),
  }
})
