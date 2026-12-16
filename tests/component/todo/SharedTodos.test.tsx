import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { CalendarView } from '@/components/calendar/CalendarView'
import { TodoView } from '@/components/todo/TodoView'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useCalendarStore } from '@/store/useCalendarStore'
import { useTodoStore } from '@/store/useTodoStore'
import type { SharedCalendar } from '@/types/calendar'
import type { Todo } from '@/types/todo'
import { addDays, localDateKey } from '@/utils/todo'

const today = localDateKey()
const team: SharedCalendar = { id: 'team', name: '스터디', role: 'EDITOR', members: [], pending: [] }
const notices: SharedCalendar = { ...team, id: 'notice', name: '학과 공지', role: 'VIEWER' }
const personal: Todo = {
  id: 'private', title: '개인 과제', priority: 'high', dueDate: today,
  createdAt: new Date().toISOString(), version: 1, completed: false,
}
const shared: Todo = { ...personal, id: 'shared', calendarId: team.id, title: '발표 준비' }
const readOnly: Todo = { ...shared, id: 'public', calendarId: notices.id, title: '수강 신청' }
const store = useTodoStore.getState
const button = (name: string) => screen.getByRole('button', { name })
const detail = () => within(screen.getByRole('dialog', { name: '투두 상세' }))

beforeEach(() => {
  useAgendaStore.setState({ ...useAgendaStore.getInitialState(), calendars: [team, notices] }, true)
  useTodoStore.setState(useTodoStore.getInitialState(), true)
  useCalendarStore.setState({ events: [], selectedDate: today, isCollapsed: false })
})

describe('공유 할 일', () => {
  it('편집 가능한 캘린더에 기간 할 일을 추가하고 다음 입력은 개인으로 되돌린다', async () => {
    const user = userEvent.setup()
    render(<TodoView />)
    expect(screen.getByRole('option', { name: /학과 공지/ })).toBeDisabled()
    await user.selectOptions(screen.getByLabelText('할 일 캘린더'), team.id)
    await user.type(screen.getByPlaceholderText('할 일을 입력하세요'), '발표 준비')
    fireEvent.change(screen.getByLabelText('기간 종료일'), { target: { value: addDays(today, 1) } })
    await user.click(button('투두 추가'))
    expect(store().todos).toMatchObject([
      { title: '발표 준비', calendarId: team.id, dueDate: today },
      { title: '발표 준비', calendarId: team.id, dueDate: addDays(today, 1) },
    ])
    expect(screen.getByLabelText('할 일 캘린더')).toHaveValue('')
    expect(button('할 일 상세 발표 준비')).toHaveTextContent(team.name)
    expect(screen.getByRole('listitem')).toHaveAttribute('draggable', 'false')
    await user.click(button('완료로 표시'))
    expect(store().todos[0].completed).toBe(true)
    await user.click(button('삭제'))
    expect(store().todos).toHaveLength(1)
  })

  it('개인 할 일은 한 번만 공유할 수 있고 루틴은 개인으로 유지한다', async () => {
    const routine = { ...personal, id: 'routine', title: '매일 복습', routineId: 'daily' }
    useTodoStore.setState({ todos: [personal, routine] })
    const user = userEvent.setup()
    render(<TodoView />)
    await user.click(button('할 일 상세 개인 과제'))
    await user.selectOptions(detail().getByLabelText('할 일 캘린더'), team.id)
    expect(detail().getByText(/메모를 포함해/)).toBeVisible()
    await user.click(button('저장'))
    expect(store().todos[0].calendarId).toBe(team.id)
    await user.click(button('할 일 상세 개인 과제'))
    expect(detail().getByLabelText('할 일 캘린더')).toBeDisabled()
    await user.click(button('취소'))
    await user.click(button('할 일 상세 매일 복습'))
    expect(detail().getByLabelText('할 일 캘린더')).toBeDisabled()
    act(() => {
      store().updateTodo(personal.id, { calendarId: undefined })
      store().updateTodo(routine.id, { calendarId: team.id })
    })
    expect(store().todos[0].calendarId).toBe(team.id)
    expect(store().todos[1].calendarId).toBeUndefined()
  })

  it('보기 전용 항목은 일반 목록·상세·축소 화면에서 변경할 수 없다', async () => {
    useTodoStore.setState({ todos: [readOnly] })
    const user = userEvent.setup()
    render(<TodoView />)
    expect(button('할 일 상세 수강 신청')).toHaveTextContent('보기 전용')
    expect(button('완료로 표시')).toBeDisabled()
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull()
    await user.click(button('할 일 상세 수강 신청'))
    expect(detail().getByLabelText('이름')).toBeDisabled()
    expect(button('저장')).toBeDisabled()
    await user.click(button('상세 창 닫기'))
    await user.click(button('투두리스트 최소화'))
    expect(screen.getByText('학과 공지')).toBeVisible()
    expect(button('완료로 표시')).toBeDisabled()
    await user.click(button('완료로 표시'))
    expect(store().todos).toEqual([readOnly])
  })

  it('권한과 관계없이 공유 순서를 고정하고 보기 전용 항목의 이월 등 직접 호출도 거절한다', () => {
    const old = { ...readOnly, dueDate: '2000-01-01' }
    const other = { ...personal, id: 'other' }
    useTodoStore.setState({ todos: [personal, old, shared, other], filter: 'allDates' })
    render(<TodoView />)
    expect(screen.queryByRole('button', { name: '다음 날로 넘기기' })).toBeNull()
    act(() => {
      store().moveTodoToNextDay(old.id)
      store().setTodoPeriod(old.id, '2000-01-03')
      store().toggleTodo(old.id)
      store().updateTodo(old.id, { title: '수정' })
      store().deleteTodo(old.id)
      store().addTodo('추가', 'low', today, undefined, undefined, undefined, notices.id)
      store().reorderTodo(shared.id, personal.id)
      store().reorderTodo(personal.id, old.id)
    })
    expect(store().todos).toEqual([personal, old, shared, other])
    act(() => store().reorderTodo(other.id, personal.id))
    expect(store().todos).toEqual([other, old, shared, personal])
  })

  it('편집 중 버전이 바뀌면 기존 입력을 유지하며 명시적으로 다시 읽기 전까지 저장을 막는다', async () => {
    useTodoStore.setState({ todos: [shared] })
    const user = userEvent.setup()
    render(<TodoView />)
    await user.click(button('할 일 상세 발표 준비'))
    await user.type(detail().getByLabelText('메모'), '초안')
    const newer = { ...shared, version: 2, title: '변경된 제목', memo: '서버 메모', dueDate: addDays(today, 1) }
    act(() => useTodoStore.setState({ todos: [newer] }))
    expect(detail().getByLabelText('메모')).toHaveValue('초안')
    expect(button('저장')).toBeDisabled()
    act(() => store().updateTodo(shared.id, { title: '이전 내용' }, { baseVersion: shared.version }))
    expect(store().todos).toEqual([newer])
    await user.click(button('최신 내용 불러오기'))
    expect(detail().getByLabelText('메모')).toHaveValue('서버 메모')
    expect(detail().getByLabelText('이름')).toHaveValue('변경된 제목')
    await user.type(detail().getByLabelText('이름'), ' 확인')
    await user.click(button('저장'))
    expect(store().todos[0].title).toBe('변경된 제목 확인')
  })

  it.each(['삭제', '권한 해제'])('편집 중 %s 시 내용을 숨기고 저장을 차단한다', async (reason) => {
    useTodoStore.setState({ todos: [shared] })
    const user = userEvent.setup()
    render(<TodoView />)
    await user.click(button('할 일 상세 발표 준비'))
    act(() => {
      if (reason === '삭제') useTodoStore.setState({ todos: [] })
      else useAgendaStore.setState({ calendars: [] })
    })
    expect(detail().getByRole('alert')).toHaveTextContent('삭제되었거나 접근 권한')
    expect(detail().queryByLabelText('이름')).toBeNull()
    expect(detail().queryByRole('button', { name: '저장' })).toBeNull()
    expect(screen.queryByText('발표 준비')).toBeNull()
  })

  it('달력의 날짜 상세에서도 공유 표시와 생성·체크 권한이 동일하다', async () => {
    useTodoStore.setState({ todos: [readOnly] })
    const user = userEvent.setup()
    render(<CalendarView />)
    const cell = screen.getByTestId(`calendar-day-${today}`)
    expect(cell).toHaveTextContent(notices.name)
    await user.click(cell)
    const day = within(screen.getByRole('dialog', { name: '날짜 상세' }))
    expect(day.getByRole('button', { name: '완료로 표시' })).toBeDisabled()
    expect(day.queryByRole('button', { name: '삭제' })).toBeNull()
    await user.selectOptions(day.getByLabelText('할 일 캘린더'), team.id)
    await user.type(day.getByLabelText('할 일 제목'), '자료 조사')
    await user.click(button('이 날짜에 투두 추가'))
    expect(store().todos[0]).toMatchObject({ title: '자료 조사', calendarId: team.id, dueDate: today })
    expect(button('할 일 상세 자료 조사')).toHaveTextContent(team.name)
    await user.click(button('할 일 상세 자료 조사'))
    expect(detail().getByLabelText('할 일 캘린더')).toHaveValue(team.id)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '투두 상세' })).toBeNull()
    expect(screen.getByRole('dialog', { name: '날짜 상세' })).toBeVisible()
  })
})
