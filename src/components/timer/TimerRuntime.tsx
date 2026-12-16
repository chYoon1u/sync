import { useEffect } from 'react'
import { TimerNotifier } from '@/services/TimerNotifier'
import { useTimerStore } from '@/store/useTimerStore'
import { getWorkspaceSignal } from '@/store/workspace'
import { localDateKey } from '@/utils/todo'

function checkTimer() {
  const now = new Date()
  useTimerStore.getState().tick(now.getTime())
  const { status, routines, startRoutine } = useTimerStore.getState()
  if (status !== 'idle' || !routines.length) return

  const date = localDateKey(now)
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const scheduled = routines.find(
    (routine) => routine.scheduledTime === time && routine.lastAutoStartDate !== date
  )
  if (scheduled) startRoutine(scheduled.id, date)
}

export function TimerRuntime() {
  const completedLabel = useTimerStore((state) => state.completedLabel)
  const completionSerial = useTimerStore((state) => state.completionSerial)
  const dismissCompletion = useTimerStore((state) => state.dismissCompletion)

  useEffect(() => {
    const workspace = getWorkspaceSignal()
    // 상태 복원이나 화면 재마운트가 아니라 실제 단계 전환에만 반응한다.
    const unsubscribe = useTimerStore.subscribe((state, previous) => {
      if (workspace.aborted || state.completionSerial === previous.completionSerial) return
      if (state.completedLabel && state.runId) {
        void TimerNotifier.notify({
          workspaceKey: useTimerStore.persist?.getOptions().name ?? 'timer-store',
          signal: workspace,
          runId: state.runId,
          completedSteps: state.completedSteps,
          message: `${state.completedLabel} 완료`,
        })
      }
    })
    const sync = () => {
      if (!workspace.aborted) checkTimer()
    }

    sync()
    const interval = window.setInterval(sync, 500)
    window.addEventListener('focus', sync)
    window.addEventListener('pageshow', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      unsubscribe()
      window.clearInterval(interval)
      window.removeEventListener('focus', sync)
      window.removeEventListener('pageshow', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  if (!completedLabel) return null
  return (
    <div className="pointer-events-none fixed right-4 bottom-14 z-[95] flex max-w-[90vw] items-center gap-3 rounded-xl bg-zinc-800 py-2 pl-4 pr-2 text-sm text-white shadow-lg">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-lime-200 text-xs font-bold text-zinc-800" aria-hidden="true">✓</span>
      <span role="status" key={completionSerial} data-testid="timer-completion">
        {completedLabel} 완료
      </span>
      <button
        type="button"
        onClick={dismissCompletion}
        aria-label="타이머 완료 알림 닫기"
        className="pointer-events-auto size-7 shrink-0 rounded-lg text-lg text-zinc-300 hover:bg-zinc-700 hover:text-white"
      >
        ×
      </button>
    </div>
  )
}
