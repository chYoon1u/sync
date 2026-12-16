import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TimerRuntime } from '@/components/timer/TimerRuntime'
import { TimerView } from '@/components/timer/TimerView'
import { useTimerStore } from '@/store/useTimerStore'
import { switchWorkspace } from '@/store/workspace'

const notify = vi.fn()
const requestPermission = vi.fn()
function mockNotifications(permission: NotificationPermission) {
  vi.stubGlobal('Notification', class {
    static permission = permission
    static requestPermission = requestPermission
    constructor(title: string, options: NotificationOptions) {
      notify(title, options.body)
    }
  })
}

function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms) })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-16T09:00:00'))
  localStorage.clear()
  useTimerStore.setState(useTimerStore.getInitialState(), true)
  mockNotifications('granted')
})

afterEach(() => {
  cleanup()
  switchWorkspace(null)
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.useRealTimers()
})

describe('TimerRuntime', () => {
  it('화면을 떠나도 종료된 단계의 이름으로 한 번만 알리고 다음 단계를 표시한다', () => {
    const store = useTimerStore.getState()
    store.addRoutine('두 단계', [
      { label: '집중', durationSeconds: 2 },
      { label: '휴식', durationSeconds: 3 },
    ], false)
    const view = render(<StrictMode><TimerRuntime /><TimerView /></StrictMode>)
    fireEvent.click(screen.getByRole('button', { name: '실행' }))
    view.rerender(<StrictMode><TimerRuntime /></StrictMode>)
    advance(2000)
    expect(notify).toHaveBeenCalledExactlyOnceWith('Sync 타이머', '집중 완료')
    expect(screen.getByTestId('timer-completion')).toHaveTextContent('집중 완료')
    fireEvent.click(screen.getByRole('button', { name: '타이머 완료 알림 닫기' }))
    expect(screen.queryByTestId('timer-completion')).toBeNull()
    view.rerender(<StrictMode><TimerRuntime /><TimerView /></StrictMode>)
    expect(screen.getByText('휴식')).toBeVisible()
    expect(screen.getByText('00:03')).toBeVisible()
    advance(4000)
    expect(notify.mock.calls).toEqual([['Sync 타이머', '집중 완료'], ['Sync 타이머', '휴식 완료']])
    expect(screen.getByText('00:00')).toBeVisible()
  })

  it.each(['denied', 'unsupported', 'error'])('%s 환경에서도 종료 상태와 앱 내 안내를 유지한다', mode => {
    if (mode === 'denied') mockNotifications('denied')
    if (mode === 'unsupported') vi.stubGlobal('Notification', undefined)
    if (mode === 'error') notify.mockImplementation(() => { throw new Error('시스템 알림 실패') })
    useTimerStore.getState().start(1, '집중')
    render(<TimerRuntime />)
    advance(2000)
    expect(useTimerStore.getState().status).toBe('idle')
    expect(screen.getByTestId('timer-completion')).toHaveTextContent('집중 완료')
    expect(notify).toHaveBeenCalledTimes(mode === 'error' ? 1 : 0)
    expect(requestPermission).not.toHaveBeenCalled()
  })

  it('권한 응답을 기다리지 않고 시작하며 일시정지와 초기화는 알리지 않는다', () => {
    mockNotifications('default')
    requestPermission.mockReturnValue(new Promise(() => {}))
    render(<><TimerRuntime /><TimerView /></>)
    fireEvent.click(screen.getByRole('button', { name: '10분' }))
    expect(requestPermission).toHaveBeenCalledOnce()
    expect(screen.getByText('10:00')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '일시정지' }))
    advance(601_000)
    expect(screen.getByText('10:00')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '계속' }))
    fireEvent.click(screen.getByRole('button', { name: '초기화' }))
    advance(601_000)
    expect(notify).not.toHaveBeenCalled()
    expect(screen.queryByTestId('timer-completion')).toBeNull()
  })

  it('예약 시각에 타이머 탭과 권한 요청 없이 하루 한 번 시작한다', () => {
    mockNotifications('default')
    useTimerStore.getState().addRoutine('예약', [{ label: '집중', durationSeconds: 2 }], false, '09:01')
    render(<StrictMode><TimerRuntime /></StrictMode>)
    advance(60_000)
    expect(useTimerStore.getState().status).toBe('running')
    advance(10_000)
    expect(useTimerStore.getState()).toMatchObject({ status: 'idle', completionSerial: 1 })
    expect(requestPermission).not.toHaveBeenCalled()
  })

  it('만료된 타이머를 복원할 때 재마운트와 복귀 신호가 겹쳐도 다시 알리지 않는다', () => {
    useTimerStore.getState().start(2, '만료')
    vi.advanceTimersByTime(3000)
    const view = render(<StrictMode><TimerRuntime /></StrictMode>)
    fireEvent(window, new Event('focus'))
    fireEvent(document, new Event('visibilitychange'))
    view.unmount()
    void useTimerStore.persist.rehydrate()
    render(<TimerRuntime />)
    advance(1000)
    expect(notify).toHaveBeenCalledExactlyOnceWith('Sync 타이머', '만료 완료')
  })

  it('계정이 바뀌면 이전 화면의 콜백이 새 계정의 타이머를 진행하지 않는다', () => {
    useTimerStore.getState().start(1, '게스트')
    const view = render(<TimerRuntime />)
    act(() => {
      switchWorkspace('other')
      useTimerStore.getState().start(1, '다른 계정')
    })
    advance(2000)
    expect(notify).not.toHaveBeenCalled()
    expect(screen.queryByTestId('timer-completion')).toBeNull()
    view.unmount()
    render(<TimerRuntime />)
    expect(notify).toHaveBeenCalledExactlyOnceWith('Sync 타이머', '다른 계정 완료')
  })
})
