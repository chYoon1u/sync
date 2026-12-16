import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface TimerStep {
  id: string
  label: string
  durationSeconds: number
}

export interface TimerRoutine {
  id: string
  name: string
  steps: TimerStep[]
  repeat: boolean
  scheduledTime?: string
  lastAutoStartDate?: string
}

interface TimerStore {
  routines: TimerRoutine[]
  status: 'idle' | 'running' | 'paused'
  label: string
  remainingSeconds: number
  endsAt: number | null
  activeRoutineId: string | null
  stepIndex: number
  runId: string | null
  completedSteps: number
  completionSerial: number
  completedLabel: string | null
  dismissCompletion: () => void
  start: (seconds: number, label?: string) => void
  pause: () => void
  resume: () => void
  reset: () => void
  tick: (now?: number) => void
  addRoutine: (
    name: string,
    steps: Array<Omit<TimerStep, 'id'>>,
    repeat: boolean,
    scheduledTime?: string
  ) => void
  deleteRoutine: (id: string) => void
  startRoutine: (id: string, autoStartDate?: string) => void
}

export const useTimerStore = create<TimerStore>()(
  persist(
    (set, get) => ({
      routines: [],
      status: 'idle',
      label: '타이머',
      remainingSeconds: 0,
      endsAt: null,
      activeRoutineId: null,
      stepIndex: 0,
      runId: null,
      completedSteps: 0,
      completionSerial: 0,
      completedLabel: null,
      dismissCompletion: () => set({ completedLabel: null }),
      start: (seconds, label = '타이머') => {
        if (!Number.isFinite(seconds) || seconds <= 0) return
        const safeSeconds = Math.max(1, Math.floor(seconds))
        set({
          status: 'running',
          label,
          remainingSeconds: safeSeconds,
          endsAt: Date.now() + safeSeconds * 1000,
          activeRoutineId: null,
          stepIndex: 0,
          runId: crypto.randomUUID(),
          completedSteps: 0,
          completedLabel: null,
        })
      },
      pause: () => {
        const { status, endsAt } = get()
        if (status !== 'running' || endsAt === null) return
        const now = Date.now()
        if (endsAt <= now) return get().tick(now)
        set({
          status: 'paused',
          remainingSeconds: Math.ceil((endsAt - now) / 1000),
          endsAt: null,
        })
      },
      resume: () => {
        const { status, remainingSeconds } = get()
        if (status !== 'paused' || remainingSeconds <= 0) return
        set({
          status: 'running',
          endsAt: Date.now() + remainingSeconds * 1000,
        })
      },
      reset: () =>
        set({
          status: 'idle',
          label: '타이머',
          remainingSeconds: 0,
          endsAt: null,
          activeRoutineId: null,
          stepIndex: 0,
          runId: null,
          completedSteps: 0,
          completedLabel: null,
        }),
      tick: (now = Date.now()) => {
        const state = get()
        if (state.status !== 'running' || state.endsAt === null) return
        const remaining = Math.max(0, Math.ceil((state.endsAt - now) / 1000))
        if (remaining > 0) {
          if (state.remainingSeconds !== remaining) set({ remainingSeconds: remaining })
          return
        }

        const routine = state.routines.find((item) => item.id === state.activeRoutineId)
        // 이전 버전에서 저장한 타이머도 모든 창이 같은 실행으로 인식한다.
        const runId = state.runId ?? `legacy:${state.activeRoutineId}:${state.stepIndex}:${state.endsAt}`
        let completedSteps = state.completedSteps + 1
        const completionSerial = state.completionSerial + 1
        let completedLabel = state.label
        if (routine) {
          // 이전 종료 시각을 기준으로 계산한다. 절전 중 지난 주기는 건너뛰고
          // 가장 최근에 끝난 단계만 알려 복귀 시 한꺼번에 알림이 뜨지 않게 한다.
          const { steps, repeat } = routine
          let end = state.endsAt
          if (repeat) {
            const cycleMs = steps.reduce((sum, step) => sum + step.durationSeconds * 1000, 0)
            if (cycleMs > 0) {
              const cycles = Math.floor((now - end) / cycleMs)
              end += cycles * cycleMs
              completedSteps += cycles * steps.length
            }
          }
          for (let offset = 1; offset <= steps.length; offset++) {
            const index = state.stepIndex + offset
            const stepIndex = repeat ? index % steps.length : index
            const step = steps[stepIndex]
            if (!step) break
            end += step.durationSeconds * 1000
            if (end > now) {
              set({
                runId,
                completedSteps,
                completionSerial,
                completedLabel,
                stepIndex,
                label: step.label,
                remainingSeconds: Math.ceil((end - now) / 1000),
                endsAt: end,
              })
              return
            }
            completedLabel = step.label
            completedSteps++
          }
        }
        set({
          runId,
          completedSteps,
          completionSerial,
          completedLabel,
          label: completedLabel,
          status: 'idle',
          remainingSeconds: 0,
          endsAt: null,
          activeRoutineId: null,
          stepIndex: 0,
        })
      },
      addRoutine: (name, steps, repeat, scheduledTime) => {
        const trimmed = name.trim()
        const validSteps = steps.filter((step) =>
          Number.isFinite(step.durationSeconds) && step.durationSeconds > 0
        )
        if (!trimmed || validSteps.length === 0) return
        set((state) => ({
          routines: [
            ...state.routines,
            {
              id: crypto.randomUUID(),
              name: trimmed,
              steps: validSteps.map((step) => ({
                ...step,
                durationSeconds: Math.max(1, Math.round(step.durationSeconds)),
                id: crypto.randomUUID(),
              })),
              repeat,
              scheduledTime: scheduledTime || undefined,
            },
          ],
        }))
      },
      deleteRoutine: (id) =>
        set((state) => ({ routines: state.routines.filter((routine) => routine.id !== id) })),
      startRoutine: (id, autoStartDate) => {
        const routine = get().routines.find((item) => item.id === id)
        const step = routine?.steps[0]
        if (!routine || !step) return
        set((state) => ({
          routines: state.routines.map((item) =>
            item.id === id && autoStartDate
              ? { ...item, lastAutoStartDate: autoStartDate }
              : item
          ),
          status: 'running',
          label: step.label,
          remainingSeconds: step.durationSeconds,
          endsAt: Date.now() + step.durationSeconds * 1000,
          activeRoutineId: id,
          stepIndex: 0,
          // 예약 실행은 여러 창의 시계가 수 ms씩 달라도 하루에 같은 실행이다.
          runId: autoStartDate ? `scheduled:${id}:${autoStartDate}` : crypto.randomUUID(),
          completedSteps: 0,
          completedLabel: autoStartDate ? state.completedLabel : null,
        }))
      },
    }),
    {
      name: 'timer-store',
      partialize: (state) => ({
        routines: state.routines,
        status: state.status,
        label: state.label,
        remainingSeconds: state.remainingSeconds,
        endsAt: state.endsAt,
        activeRoutineId: state.activeRoutineId,
        stepIndex: state.stepIndex,
        runId: state.runId,
        completedSteps: state.completedSteps,
      }),
    }
  )
)
