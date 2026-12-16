import { useEffect, useState, type ReactNode } from 'react'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useSessionStore } from '@/store/useSessionStore'
import { useUIStore } from '@/store/useUIStore'

import { SyncConflicts } from './SyncConflicts'

export function AgendaBoundary({ children }: { children: ReactNode }) {
  const { user, refresh: checkSession, signOut } = useSessionStore()
  const { userId, connect, refresh, ready, busy, saving, loadError, saveError,
    offline, pending, conflicts, storageError } = useAgendaStore()
  const [showConflicts, setShowConflicts] = useState(false)
  const account = user?.id

  useEffect(() => {
    if (!account) return
    // The workspace signal owns the subscription, including across StrictMode remounts.
    connect(account, checkSession)
    const disconnected = () => useAgendaStore.setState({ offline: true })
    window.addEventListener('offline', disconnected)
    const reload = () => void refresh()
    const unsubscribe = useUIStore.subscribe(({ activeTab }, previous) => {
      if (activeTab !== previous.activeTab && ['todo', 'calendar'].includes(activeTab)) reload()
    })
    window.addEventListener('focus', reload)
    window.addEventListener('online', reload)
    return () => {
      unsubscribe()
      window.removeEventListener('offline', disconnected)
      window.removeEventListener('focus', reload)
      window.removeEventListener('online', reload)
    }
  }, [account, checkSession, connect, refresh])

  useEffect(() => {
    if (!account || !offline) return
    const timer = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') void refresh()
    }, 15000)
    return () => window.clearInterval(timer)
  }, [account, offline, refresh])

  if (!account) return children
  if (!ready || userId !== account) {
    return (
      <div className="m-auto space-y-4 p-6 text-center text-sm text-zinc-600 dark:text-zinc-300">
        {loadError && !busy ? (
          <>
            <p role="alert">{loadError}</p>
            <button className="accent-bg rounded-lg px-4 py-2 text-white" onClick={() => void refresh()}>다시 시도</button>
            <button className="ml-3 px-3 py-2" onClick={() => void signOut()}>로그아웃</button>
          </>
        ) : <p role="status">할 일과 일정을 불러오는 중…</p>}
      </div>
    )
  }

  return (
    <>
      {children}
      {saving && !offline && <p role="status" className="pointer-events-none fixed bottom-3 right-3 z-70 rounded-full bg-zinc-800 px-3 py-1.5 text-xs text-white">동기화 중…</p>}
      {(offline || saveError || loadError || storageError || conflicts.length > 0) && (
        <div role="alert" className="fixed bottom-4 left-1/2 z-80 flex max-w-full -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl bg-zinc-800 px-4 py-3 text-xs text-white shadow-lg">
          {storageError && <span>{storageError}</span>}
          {offline ? <span>오프라인 · {pending ? `기기에 저장됨 · 동기화 대기 ${pending}건` : '연결되면 자동으로 동기화합니다.'}</span>
            : (saveError || loadError) && <span>{saveError || loadError}</span>}
          {conflicts.length > 0 && <button className="font-semibold underline" onClick={() => setShowConflicts(true)}>보류된 변경 {conflicts.length}건 확인</button>}
          <button className="font-semibold underline" disabled={busy || saving} onClick={() => void refresh()}>다시 시도</button>
        </div>
      )}
      {showConflicts && conflicts.length > 0 && <SyncConflicts close={() => setShowConflicts(false)} />}
    </>
  )
}
