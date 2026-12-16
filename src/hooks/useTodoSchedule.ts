import { useEffect } from 'react'
import { targets } from '@/services/agendaLocal'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useTodoStore } from '@/store/useTodoStore'
import { getWorkspaceSignal } from '@/store/workspace'
import { localDateKey } from '@/utils/todo'

// AgendaBoundary가 계정의 서버 자료나 오프라인 캐시를 복원한 뒤에만 실행한다.
export function useTodoSchedule() {
  const cutoffTime = useTodoStore((state) => state.rollover.cutoffTime)
  const enabledOn = useTodoStore((state) => state.rollover.enabledOn)

  useEffect(() => {
    const workspace = getWorkspaceSignal()
    let timeout: number
    let preparedDate: string | undefined

    const check = () => {
      window.clearTimeout(timeout)
      if (workspace.aborted) return
      const now = new Date()
      const today = localDateKey(now)
      const store = useTodoStore.getState()
      if (store.today !== today) useTodoStore.setState({ today })
      if (preparedDate !== today) {
        preparedDate = today
        if (store.routines.length) store.materializeRoutines(today)
      }

      if (enabledOn) {
        const { conflicts } = useAgendaStore.getState()
        const blocked = new Set(conflicts.flatMap(({ mutation }) => targets(mutation)))
        store.rollOverDueTodos(now, blocked)
      }

      // 분 경계에 맞춰 시계를 다시 읽는다. 절전·시각 변경 시 누적 오차를 만들지 않는다.
      timeout = window.setTimeout(check, 60_000 - Date.now() % 60_000)
    }

    check()
    window.addEventListener('focus', check)
    window.addEventListener('pageshow', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener('focus', check)
      window.removeEventListener('pageshow', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [cutoffTime, enabledOn])
}
