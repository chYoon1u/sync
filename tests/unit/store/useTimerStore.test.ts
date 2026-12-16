import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTimerStore } from '@/store/useTimerStore'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-06-22T09:00:00'))
  useTimerStore.setState(useTimerStore.getInitialState(), true)
})

afterEach(() => { vi.useRealTimers() })

describe('useTimerStore', () => {
  it('타이머를 시작하고 일시정지/재개한다', () => {
    act(() => useTimerStore.getState().start(60, '집중'))
    const runId = useTimerStore.getState().runId
    expect(runId).toBeTruthy()
    expect(useTimerStore.getState()).toMatchObject({
      status: 'running',
      label: '집중',
      remainingSeconds: 60,
    })

    vi.advanceTimersByTime(10_000)
    act(() => useTimerStore.getState().pause())
    expect(useTimerStore.getState().remainingSeconds).toBe(50)
    vi.advanceTimersByTime(30_000)
    useTimerStore.getState().tick()
    expect(useTimerStore.getState().remainingSeconds).toBe(50)

    act(() => useTimerStore.getState().resume())
    expect(useTimerStore.getState()).toMatchObject({ status: 'running', endsAt: Date.now() + 50_000, runId })
    useTimerStore.getState().start(50, '집중')
    expect(useTimerStore.getState().runId).not.toBe(runId)
  })

  it('루틴의 다음 단계로 자동 전환한다', () => {
    act(() =>
      useTimerStore.getState().addRoutine(
        '뽀모도로',
        [
          { label: '집중', durationSeconds: 2 },
          { label: '휴식', durationSeconds: 3 },
        ],
        false
      )
    )
    const routine = useTimerStore.getState().routines[0]
    act(() => useTimerStore.getState().startRoutine(routine.id))
    act(() => useTimerStore.getState().tick(Date.now() + 2_000))

    expect(useTimerStore.getState()).toMatchObject({
      status: 'running',
      label: '휴식',
      stepIndex: 1,
      remainingSeconds: 3,
      completedLabel: '집중',
      completionSerial: 1,
    })
  })

  it('반복 루틴은 마지막 단계 뒤 첫 단계로 돌아간다', () => {
    act(() =>
      useTimerStore.getState().addRoutine(
        '반복',
        [{ label: '집중', durationSeconds: 1 }],
        true
      )
    )
    const routine = useTimerStore.getState().routines[0]
    act(() => useTimerStore.getState().startRoutine(routine.id))
    act(() => useTimerStore.getState().tick(Date.now() + 1_000))

    expect(useTimerStore.getState()).toMatchObject({
      status: 'running',
      label: '집중',
      stepIndex: 0,
    })
  })

  it('절전 복귀 시 이전 종료 시각에 맞춰 여러 주기를 건너뛰고 마지막 완료 단계만 기록한다', () => {
    const store = useTimerStore.getState()
    store.addRoutine('반복', [
      { label: '집중', durationSeconds: 3 },
      { label: '휴식', durationSeconds: 2 },
    ], true)
    store.startRoutine(useTimerStore.getState().routines[0].id)
    store.tick(Date.now() + 3_601_500)
    store.tick(Date.now() + 3_601_500)
    expect(useTimerStore.getState()).toMatchObject({
      stepIndex: 0, label: '집중', remainingSeconds: 2, endsAt: Date.now() + 3_603_000,
      completedLabel: '휴식', completionSerial: 1, completedSteps: 1440,
    })
  })

  it('새 창에서 실행 ID와 진행한 단계 수를 복원하고 화면의 완료 표시는 복원하지 않는다', async () => {
    const store = useTimerStore.getState()
    store.addRoutine('반복', [{ label: '집중', durationSeconds: 2 }], true)
    store.startRoutine(useTimerStore.getState().routines[0].id)
    const { runId } = useTimerStore.getState()
    store.tick(Date.now() + 4000)
    const saved = localStorage.getItem('timer-store')!
    useTimerStore.setState(useTimerStore.getInitialState(), true)
    localStorage.setItem('timer-store', saved)
    await useTimerStore.persist.rehydrate()
    expect(useTimerStore.getState()).toMatchObject({ runId, completedSteps: 2, completedLabel: null })
    store.tick(Date.now() + 6000)
    expect(useTimerStore.getState()).toMatchObject({ runId, completedSteps: 3, completionSerial: 1 })
  })

  it('같은 예약일에 시각 차이가 있는 두 창은 같은 실행 ID를 사용한다', () => {
    const store = useTimerStore.getState()
    store.addRoutine('예약', [{ label: '집중', durationSeconds: 60 }], false, '09:00')
    const { id } = useTimerStore.getState().routines[0]
    store.startRoutine(id, '2026-06-22')
    const { runId } = useTimerStore.getState()
    vi.advanceTimersByTime(350)
    store.startRoutine(id, '2026-06-22')
    expect(useTimerStore.getState().runId).toBe(runId)
    store.startRoutine(id, '2026-06-23')
    expect(useTimerStore.getState().runId).not.toBe(runId)
  })

  it('종료 경계에서 일시정지를 눌러도 0초에 멈추거나 여러 번 끝나지 않는다', () => {
    const store = useTimerStore.getState()
    store.start(1, '집중')
    vi.advanceTimersByTime(1000)
    store.pause()
    store.tick()
    expect(useTimerStore.getState()).toMatchObject({
      status: 'idle', completedLabel: '집중', completionSerial: 1,
    })
  })
})
