import { Fragment, useEffect, type ReactNode } from 'react'
import { useSessionStore } from '@/store/useSessionStore'

export function SessionBoundary({ children }: { children: ReactNode }) {
  const { ready, changing, user, refresh } = useSessionStore()

  useEffect(() => {
    const recheck = () => void refresh()
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) recheck()
    }
    // 같은 브라우저의 다른 탭에는 계정 정보 대신 재조회 신호만 보낸다.
    const changes = 'BroadcastChannel' in window ? new BroadcastChannel('sync-session') : null
    if (changes) changes.onmessage = recheck
    const unsubscribe = useSessionStore.subscribe((current, previous) => {
      if ((!previous.ready || previous.changing) && current.user?.id !== previous.user?.id) {
        changes?.postMessage('changed')
      }
    })
    recheck()
    window.addEventListener('focus', recheck)
    window.addEventListener('online', recheck)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      unsubscribe()
      changes?.close()
      window.removeEventListener('focus', recheck)
      window.removeEventListener('online', recheck)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [refresh])

  if (!ready || changing) {
    return (
      <div role="status" className="m-auto text-sm text-zinc-500 dark:text-zinc-400">
        {changing ? '계정 전환 중…' : '계정 확인 중…'}
      </div>
    )
  }

  // 계정이 바뀌면 편집 중인 입력값과 팝업 등 컴포넌트 내부 상태도 초기화한다.
  return <Fragment key={user?.id ?? 'guest'}>{children}</Fragment>
}
