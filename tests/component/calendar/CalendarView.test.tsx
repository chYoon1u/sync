import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarView } from '@/components/calendar/CalendarView'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useCalendarStore } from '@/store/useCalendarStore'
import { useTodoStore } from '@/store/useTodoStore'
import { useSessionStore } from '@/store/useSessionStore'
import { formatYearMonth } from '@/utils/date'

const date = '2026-12-31'
const next = '2027-01-01'
const cell = (day: string) => screen.getByTestId(`calendar-day-${day}`)
const detail = () => within(screen.getByRole('dialog', { name: '날짜 상세' }))
const button = (name: string) => detail().getByRole('button', { name })

beforeEach(() => {
  useSessionStore.setState({ user: null })
  useAgendaStore.setState(useAgendaStore.getInitialState(), true)
  useTodoStore.setState({ todos: [] })
  useCalendarStore.setState({ events: [], selectedDate: date, isCollapsed: false })
})

describe('CalendarView', () => {
  it('같은 날의 할 일과 일정을 구분하고 일정만 다음 해로 옮겨 편집·삭제한다', async () => {
    const user = userEvent.setup()
    useTodoStore.getState().addTodo('과제 제출', 'high', date)
    render(<CalendarView />)
    expect(screen.queryByRole('button', { name: '공유 캘린더' })).toBeNull()
    await user.click(cell(date))
    await user.click(button('일정 추가'))
    await user.type(detail().getByLabelText('일정 제목'), '연말 회의')
    await user.type(detail().getByLabelText('일정 설명'), '팀 발표')
    await user.click(button('일정 저장'))
    expect(within(cell(date)).getByText('연말 회의')).toBeVisible()
    expect(within(cell(date)).getByText('과제 제출')).toBeVisible()
    expect(detail().getByText('팀 발표')).toBeVisible()
    const id = useCalendarStore.getState().events[0].id
    await user.click(button('일정 상세 연말 회의'))
    expect(detail().queryByRole('button', { name: '변경 이력' })).toBeNull()
    fireEvent.change(detail().getByLabelText('일정 날짜'), { target: { value: next } })
    await user.click(button('일정 저장'))
    expect(await screen.findByText(formatYearMonth(2027, 0))).toBeVisible()
    expect(within(cell(next)).getByText('연말 회의')).toBeVisible()
    expect(within(cell(date)).queryByText('연말 회의')).toBeNull()
    expect(within(cell(date)).getByText('과제 제출')).toBeVisible()
    expect(useCalendarStore.getState().events).toMatchObject([{ date: next, id }])
    await user.click(button('일정 상세 연말 회의'))
    await user.click(button('일정 삭제'))
    await user.click(button('삭제 확인'))
    expect(useCalendarStore.getState().events).toHaveLength(0)
  })

  it('시작 시간 누락과 잘못된 종료 시간을 저장 전에 안내한다', async () => {
    const user = userEvent.setup()
    render(<CalendarView />)
    await user.click(cell(date))
    await user.click(button('일정 추가'))
    await user.type(detail().getByLabelText('일정 제목'), '미팅')
    fireEvent.change(detail().getByLabelText('종료 시간'), { target: { value: '14:00' } })
    expect(detail().getByRole('alert')).toHaveTextContent('시작 시간을 입력')
    fireEvent.change(detail().getByLabelText('시작 시간'), { target: { value: '14:00' } })
    expect(button('일정 저장')).toBeDisabled()
    expect(detail().getByRole('alert')).toHaveTextContent('시작 시간보다 늦어야')
    fireEvent.change(detail().getByLabelText('종료 시간'), { target: { value: '15:00' } })
    expect(button('일정 저장')).toBeEnabled()
  })

  it('보기 전용 캘린더는 수정, 삭제, 신규 등록을 막고 편집 가능한 공유 공간은 선택할 수 있다', async () => {
    const user = userEvent.setup()
    const saveEvent = vi.fn().mockRejectedValue(new Error('권한이 변경되었습니다.'))
    useSessionStore.setState({ user: { id: 'b', email: 'b@sync.example', displayName: 'B', profileImageUrl: null } })
    useAgendaStore.setState({
      calendars: [
        { id: 'one', name: '학사일정', role: 'VIEWER', members: [], pending: [] },
        { id: 'two', name: '스터디', role: 'EDITOR', members: [], pending: [] },
      ],
      saveEvent,
    })
    useCalendarStore.setState({ events: [{ id: '1', date, calendarId: 'one', title: '종강' }] })
    render(<CalendarView />)
    expect(screen.getByRole('button', { name: '공유 캘린더' })).toBeVisible()
    await user.click(cell(date))
    await user.click(button('일정 상세 종강'))
    expect(detail().getByText('보기 전용')).toBeVisible()
    expect(detail().getByLabelText('일정 제목')).toBeDisabled()
    expect(detail().queryByText('일정 저장')).toBeNull()
    expect(detail().queryByText('일정 삭제')).toBeNull()
    await user.click(button('목록으로'))
    await user.click(button('일정 추가'))
    expect(detail().getByRole('option', { name: /학사일정/ })).toBeDisabled()
    await user.selectOptions(detail().getByLabelText('일정 캘린더'), 'two')
    await user.type(detail().getByLabelText('일정 제목'), '모임')
    await user.click(button('일정 저장'))
    expect(saveEvent).toHaveBeenCalledWith(expect.objectContaining({ calendarId: 'two', title: '모임', date }), undefined, undefined)
    expect(detail().getByRole('alert')).toHaveTextContent('권한이 변경되었습니다.')
    expect(detail().getByLabelText('일정 제목')).toHaveValue('모임')
  })
})
