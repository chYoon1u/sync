import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DayDetail } from '@/components/calendar/DayDetail'
import { AgendaError } from '@/services/agenda'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useCalendarStore } from '@/store/useCalendarStore'
import { useSessionStore } from '@/store/useSessionStore'
import type { CalendarEvent, SharedCalendar } from '@/types/calendar'

const team: SharedCalendar = { id: 'team', name: '스터디', members: [], pending: [], role: 'EDITOR' }
const initial = {
  id: 'event', version: 1, calendarId: team.id, date: '2026-12-31',
  title: '연말 회의', startTime: '14:00', description: '발표 준비',
}
const moved = {
  ...initial, version: 2, date: '2027-01-01',
  title: '신년 회의', startTime: '15:00', endTime: '16:00', description: '발표 순서 확정',
}
const button = (name: string) => screen.getByRole('button', { name })
const rejected = (current: CalendarEvent) => new AgendaError(409, '일정이 변경되었습니다.', current)
const conflict = () => screen.getByRole('alert', { name: '일정 충돌' })

async function openEvent() {
  const user = userEvent.setup()
  render(<DayDetail selectedDate={initial.date} />)
  await user.click(button('일정 상세 연말 회의'))
  return user
}

beforeEach(() => {
  useSessionStore.setState({ user: { id: 'a', email: 'a@sync.example', displayName: 'A', profileImageUrl: null } })
  useAgendaStore.setState({ ...useAgendaStore.getInitialState(), calendars: [team] }, true)
  useCalendarStore.setState({ events: [initial] })
})

describe('일정 버전과 변경 이력', () => {
  it('다른 날짜로 옮겨져도 입력과 원래 버전을 보존하고 비교한 버전으로만 다시 저장한다', async () => {
    const newer = { ...moved, version: 3, title: '추가 변경' }
    const saveEvent = vi.fn().mockRejectedValueOnce(rejected(moved)).mockRejectedValueOnce(rejected(newer))
      .mockResolvedValueOnce(undefined)
    useAgendaStore.setState({ saveEvent })
    const user = await openEvent()
    fireEvent.change(screen.getByLabelText('시작 시간'), { target: { value: '13:00' } })
    await user.type(screen.getByLabelText('일정 설명'), ' 완료')
    act(() => useCalendarStore.setState({ events: [moved] }))
    expect(screen.getByLabelText('일정 날짜')).toHaveValue(initial.date)
    expect(screen.getByLabelText('시작 시간')).toHaveValue('13:00')
    expect(screen.getByLabelText('일정 설명')).toHaveValue('발표 준비 완료')
    await user.click(button('일정 저장'))
    const draft = expect.objectContaining({ title: initial.title, startTime: '13:00', date: initial.date, description: '발표 준비 완료' })
    expect(saveEvent).toHaveBeenCalledWith(draft, initial.id, 1)
    for (const text of ['연말 회의', initial.date, '13:00', '발표 준비 완료', '신년 회의', moved.date, '15:00 – 16:00', moved.description]) {
      expect(conflict()).toHaveTextContent(text)
    }
    await user.click(screen.getByLabelText('일정 제목'))
    await user.keyboard('{Enter}')
    expect(saveEvent).toHaveBeenCalledTimes(1)
    act(() => useCalendarStore.setState({ events: [newer] }))
    await user.click(button('내 변경으로 저장'))
    expect(saveEvent).toHaveBeenNthCalledWith(2, draft, initial.id, 2)
    expect(conflict()).toHaveTextContent('추가 변경')
    await user.click(button('내 변경으로 저장'))
    expect(saveEvent).toHaveBeenNthCalledWith(3, draft, initial.id, 3)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('최신 내용을 불러온 경우에만 폼과 다음 저장의 기준 버전을 바꾼다', async () => {
    const saveEvent = vi.fn().mockRejectedValueOnce(rejected(moved)).mockResolvedValueOnce(undefined)
    useAgendaStore.setState({ saveEvent })
    const user = await openEvent()
    await user.type(screen.getByLabelText('일정 제목'), ' 취소')
    await user.click(button('일정 저장'))
    await user.click(button('최신 내용 불러오기'))
    expect(saveEvent).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('일정 제목')).toHaveValue(moved.title)
    expect(screen.getByLabelText('일정 날짜')).toHaveValue(moved.date)
    expect(screen.getByLabelText('시작 시간')).toHaveValue(moved.startTime)
    expect(screen.getByLabelText('종료 시간')).toHaveValue(moved.endTime)
    expect(screen.getByLabelText('일정 설명')).toHaveValue(moved.description)
    await user.click(button('일정 저장'))
    expect(saveEvent).toHaveBeenLastCalledWith(expect.objectContaining({ title: moved.title }), initial.id, 2)
  })

  it('삭제 중 충돌하면 최신 일정에 대한 삭제를 다시 확인한다', async () => {
    const removeEvent = vi.fn().mockRejectedValueOnce(rejected(moved)).mockResolvedValueOnce(undefined)
    useAgendaStore.setState({ removeEvent })
    const user = await openEvent()
    await user.click(button('일정 삭제'))
    act(() => useCalendarStore.setState({ events: [moved] }))
    await user.click(button('삭제 확인'))
    expect(removeEvent).toHaveBeenCalledWith(initial.id, 1)
    expect(conflict()).toHaveTextContent(moved.title)
    await user.click(button('최신 일정 삭제'))
    expect(removeEvent).toHaveBeenLastCalledWith(initial.id, 2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('삭제가 먼저 반영되어도 폼을 유지하고 삭제된 일정의 덮어쓰기를 막는다', async () => {
    const deleted = { ...initial, deletedAt: '2026-12-30T10:00:00Z', version: 2 }
    const saveEvent = vi.fn().mockRejectedValueOnce(rejected(deleted))
    useAgendaStore.setState({ saveEvent })
    const user = await openEvent()
    await user.type(screen.getByLabelText('일정 제목'), ' 변경')
    act(() => useCalendarStore.setState({ events: [] }))
    await user.click(button('일정 저장'))
    expect(saveEvent).toHaveBeenCalledWith(expect.objectContaining({ title: '연말 회의 변경' }), initial.id, 1)
    expect(conflict()).toHaveTextContent('이미 삭제된 일정')
    expect(screen.getByLabelText('일정 제목')).toHaveValue('연말 회의 변경')
    expect(screen.queryByRole('button', { name: '내 변경으로 저장' })).toBeNull()
    await user.click(button('목록으로'))
    expect(screen.getByText('등록된 일정이 없습니다.')).toBeVisible()
  })

  it('보기 전용 구성원도 요청 시 최신순 이력을 보고, 권한이 사라지면 폼과 이력을 숨긴다', async () => {
    const created = { ...initial, action: 'CREATE', editorName: '윤주', changedAt: '2026-12-30T09:00:00Z' }
    const updated = { ...moved, action: 'UPDATE', editorName: '민재', changedAt: '2026-12-30T11:00:00Z' }
    const getRevisions = vi.fn().mockResolvedValueOnce([created]).mockResolvedValueOnce([created, updated])
    useAgendaStore.setState({ getRevisions, calendars: [{ ...team, role: 'VIEWER' }] })
    const user = await openEvent()
    expect(getRevisions).not.toHaveBeenCalled()
    await user.click(button('변경 이력'))
    expect(getRevisions).toHaveBeenCalledWith(initial.id)
    expect(await screen.findByText('윤주')).toBeVisible()
    act(() => useCalendarStore.setState({ events: [moved] }))
    expect(await screen.findByText('민재')).toBeVisible()
    expect(screen.getByLabelText('일정 제목')).toHaveValue(moved.title)
    expect(screen.getByLabelText('시작 시간')).toHaveValue(moved.startTime)
    expect(screen.getByLabelText('일정 날짜')).toHaveValue(moved.date)
    expect(screen.queryByRole('button', { name: '최신 내용 불러오기' })).toBeNull()
    const rows = within(screen.getByRole('region', { name: '일정 변경 이력' })).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('v2 · 수정')
    expect(rows[0]).toHaveTextContent(moved.description)
    expect(rows[1]).toHaveTextContent('v1 · 생성')
    act(() => useAgendaStore.setState({ calendars: [] }))
    expect(screen.queryByLabelText('일정 제목')).toBeNull()
    expect(screen.queryByText('민재')).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent('접근할 수 없습니다')
  })
})
