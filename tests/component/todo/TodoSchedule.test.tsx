import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TodoView } from '@/components/todo/TodoView'
import { useTodoSchedule } from '@/hooks/useTodoSchedule'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useTodoStore } from '@/store/useTodoStore'
import { switchWorkspace } from '@/store/workspace'

const store = useTodoStore.getState
const day = '2026-12-16'

function Todos() {
  useTodoSchedule()
  return <TodoView />
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(day + 'T22:59:59'))
  localStorage.clear()
  useTodoStore.setState(useTodoStore.getInitialState(), true)
  store().saveRolloverSettings(true, '23:00')
  store().addTodo('발표 준비', 'high', day)
})

afterEach(() => {
  cleanup()
  useAgendaStore.setState({ calendars: [] })
  switchWorkspace(null)
  vi.useRealTimers()
})

describe('작업 공간의 날짜와 이월', () => {
  it('마감 뒤 개인 기본값만 내일로 바꾸고 공유·과거·날짜 없음과 설정 해제를 구분한다', () => {
    useAgendaStore.setState({ calendars: [
      { id: 'team', name: '팀', role: 'EDITOR', members: [], pending: [] },
    ] })
    render(<Todos />)
    const date = screen.getByLabelText('시작 날짜')
    const calendar = screen.getByLabelText('할 일 캘린더')
    const add = (title: string) => {
      fireEvent.change(screen.getByPlaceholderText('할 일을 입력하세요'), { target: { value: title } })
      fireEvent.click(screen.getByRole('button', { name: '투두 추가' }))
      return store().todos[0]
    }
    expect(date).toHaveValue(day)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(date).toHaveValue('2026-12-17')
    expect(screen.getByText(/기본 날짜가 내일/)).toBeVisible()
    expect(add('기본 날짜').dueDate).toBe('2026-12-17')
    fireEvent.change(calendar, { target: { value: 'team' } })
    expect(date).toHaveValue(day)
    expect(add('공유')).toMatchObject({ calendarId: 'team', dueDate: day })
    fireEvent.change(date, { target: { value: '2026-12-15' } })
    expect(add('과거').dueDate).toBe('2026-12-15')
    fireEvent.change(date, { target: { value: '' } })
    expect(add('날짜 없음').dueDate).toBeUndefined()
    expect(store().rollover.lateIds).toBeUndefined()
    act(() => { store().saveRolloverSettings(false, '23:00') })
    expect(date).toHaveValue(day)
  })

  it('마감 전에 편집하던 기간은 시작일과 종료일을 그대로 유지한다', () => {
    render(<Todos />)
    fireEvent.change(screen.getByLabelText('기간 종료일'), { target: { value: '2026-12-18' } })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(screen.getByLabelText('시작 날짜')).toHaveValue(day)
    expect(screen.getByLabelText('기간 종료일')).toHaveValue('2026-12-18')
    expect(screen.queryByText(/자정까지 끝내지 않으면/)).not.toBeInTheDocument()
  })

  it('마감 직전에 열린 상세 화면이 변경된 날짜를 덮어쓰지 못하게 한다', () => {
    render(<StrictMode><Todos /></StrictMode>)
    fireEvent.click(screen.getByRole('button', { name: '할 일 상세 발표 준비' }))
    act(() => { vi.advanceTimersByTime(1000) })
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '최신 내용 불러오기' }))
    expect(screen.getByLabelText('날짜')).toHaveValue('2026-12-17')
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled()
    expect(store().rollover.lastRun?.count).toBe(1)
  })

  it('자정에 오늘 목록과 새 입력의 기본 날짜를 갱신하고 복귀 신호가 겹쳐도 다시 옮기지 않는다', () => {
    render(<Todos />)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(screen.queryByText('발표 준비')).not.toBeInTheDocument()
    vi.setSystemTime(new Date('2026-12-17T00:01:00'))
    fireEvent(window, new Event('focus'))
    fireEvent(document, new Event('visibilitychange'))
    expect(screen.getByText('발표 준비')).toBeVisible()
    expect(screen.getByLabelText('시작 날짜')).toHaveValue('2026-12-17')
    expect(store().rollover.lastRun).toEqual({ date: day, count: 1 })
  })

  it('이전 계정의 예약이 새 계정의 항목을 바꾸지 않는다', () => {
    render(<Todos />)
    act(() => {
      switchWorkspace('other')
      store().addTodo('다른 계정', 'high', day)
      store().saveRolloverSettings(true, '23:00')
    })
    act(() => { vi.advanceTimersByTime(2000) })
    expect(store().todos[0].dueDate).toBe(day)
    expect(store().rollover.lastRun).toBeUndefined()
  })
})
