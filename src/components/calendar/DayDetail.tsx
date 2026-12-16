import { useState } from 'react'
import { TodoCalendarBadge, TodoCalendarSelect } from '@/components/todo/TodoCalendar'
import { TodoDetailModal } from '@/components/todo/TodoDetailModal'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useCalendarStore } from '@/store/useCalendarStore'
import { canEditTodo, useTodoStore } from '@/store/useTodoStore'
import type { CalendarEvent } from '@/types/calendar'
import type { Priority, Todo } from '@/types/todo'
import { formatDate } from '@/utils/date'
import { EventForm } from './EventForm'
import { emptyDay, useDayGroups } from './useDayGroups'

const PRIORITY_BADGE: Record<Priority, string> = {
  high: 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400',
  medium: 'bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400',
  low: 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400',
}

const PRIORITY_LABEL: Record<Priority, string> = { high: '높음', medium: '중간', low: '낮음' }

interface Props {
  selectedDate: string
  onClose?: () => void
  onSelectDate?: (date: string) => void
}

export function DayDetail({ selectedDate, onClose, onSelectDate }: Props) {
  const calendars = useAgendaStore((state) => state.calendars)
  const { events, todos } = useDayGroups().get(selectedDate) ?? emptyDay
  // 목록이 갱신되어 날짜가 바뀌거나 항목이 사라져도 편집을 시작한 버전을 유지한다.
  const [editing, setEditing] = useState<'new' | CalendarEvent | null>(null)
  const target = editing && editing !== 'new' ? editing : undefined
  const formOpen = editing !== null
  const role = calendars.find((item) => item.id === target?.calendarId)?.role
  const accessLost = target?.calendarId && !role
  const live = useCalendarStore((state) => target && state.events.find((item) => item.id === target.id))

  return (
    <div
      className="flex h-full flex-col gap-3"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        if (formOpen) setEditing(null)
        else onClose?.()
      }}
    >
      <div className="flex items-center justify-between border-b border-zinc-100 pb-2 dark:border-zinc-800">
        <h3 className="text-base font-semibold text-zinc-800 dark:text-zinc-100">
          {formatDate((role === 'VIEWER' ? live?.date : target?.date) ?? selectedDate)}
        </h3>
        {onClose && (
          <button type="button" onClick={onClose} className="accent-hover rounded-lg p-1.5 text-zinc-500" aria-label="날짜 상세 닫기">
            <svg className="size-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        )}
      </div>
      <div key={formOpen ? 'form' : 'list'} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-0.5 pb-3">
        {accessLost ? (
          <div className="space-y-3 text-xs">
            <p role="alert">더 이상 이 공유 캘린더에 접근할 수 없습니다.</p>
            <button type="button" className="accent-soft accent-text rounded-lg px-3 py-2" onClick={() => setEditing(null)}>목록으로</button>
          </div>
        ) : formOpen ? (
          <EventForm
            key={target?.version}
            selectedDate={selectedDate}
            event={target}
            live={live}
            onReload={setEditing}
            onClose={() => setEditing(null)}
            onSaved={(date) => {
              setEditing(null)
              onSelectDate?.(date)
            }}
          />
        ) : (
          <>
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">일정 {events.length}</h4>
                <button
                  type="button"
                  onClick={() => setEditing('new')}
                  className="accent-soft accent-text flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold"
                >
                  <span aria-hidden="true">＋</span>일정 추가
                </button>
              </div>
              {events.length === 0 && <p className="py-2 text-[11px] text-zinc-400">등록된 일정이 없습니다.</p>}
              {events.map((entry) => {
                const shared = calendars.find((item) => item.id === entry.calendarId)
                return (
                  <button key={entry.id} type="button" aria-label={`일정 상세 ${entry.title}`}
                    className={`block w-full rounded-lg border-l-[3px] bg-zinc-50 px-3 py-2 text-left hover:bg-zinc-100 dark:bg-zinc-800 dark:hover:bg-zinc-700 ${
                      entry.calendarId ? 'border-sky-500' : 'border-[var(--accent)]'
                    }`}
                    onClick={() => setEditing(entry)}
                  >
                    <span className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span className="shrink-0 tabular-nums">{entry.startTime || '종일'}{entry.endTime && ` – ${entry.endTime}`}</span>
                      <span className={`truncate ${entry.calendarId ? 'text-sky-700 dark:text-sky-300' : 'accent-text'}`}>
                        {entry.calendarId ? shared?.name ?? '공유' : '개인'}
                      </span>
                    </span>
                    <span className="block break-words text-xs font-semibold text-zinc-800 dark:text-zinc-100">{entry.title}</span>
                    {entry.description && <span className="mt-1 line-clamp-2 break-words text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">{entry.description}</span>}
                  </button>
                )
              })}
            </section>
            <TodoSection selectedDate={selectedDate} dayTodos={todos.filter((todo) =>
              !todo.calendarId || calendars.some((item) => item.id === todo.calendarId))} />
          </>
        )}
      </div>
    </div>
  )
}

function TodoSection({ selectedDate, dayTodos }: { selectedDate: string; dayTodos: Todo[] }) {
  const { addTodo, toggleTodo, deleteTodo } = useTodoStore()
  const calendars = useAgendaStore((state) => state.calendars)
  const [selectedTodo, setSelectedTodo] = useState<Todo | null>(null)
  const [calendarId, setCalendarId] = useState('')
  const writable = canEditTodo(calendarId, calendars)
  const [inputValue, setInputValue] = useState('')
  const [priority, setPriority] = useState<Priority>('medium')
  const [dueTime, setDueTime] = useState('')

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = inputValue.trim()
    if (!trimmed || !writable) return
    addTodo(trimmed, priority, selectedDate, undefined, dueTime || undefined, undefined, calendarId || undefined)
    setCalendarId('')
    setInputValue('')
    setPriority('medium')
    setDueTime('')
  }

  return (
    <section className="space-y-2 border-t border-zinc-100 pt-4 dark:border-zinc-800">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">할 일 {dayTodos.length}</h4>
        {dayTodos.length > 0 && (
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {dayTodos.filter((todo) => todo.completed).length} / {dayTodos.length} 완료
          </span>
        )}
      </div>

      {/* 빠른 추가 폼 */}
      <form onSubmit={handleAdd} className="space-y-2">
        <div className="flex gap-2">
          <input
            type="text"
            maxLength={500}
            aria-label="할 일 제목"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="이 날짜에 추가..."
            className="accent-focus min-w-0 flex-1 bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-600 rounded-xl px-3 py-2 text-sm text-zinc-800 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none transition"
          />
          <button
            type="submit"
            disabled={!inputValue.trim() || !writable}
            className="accent-bg accent-bg-hover flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white transition disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="이 날짜에 투두 추가"
            title="투두 추가"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
        <div className="flex gap-1">
          {(['high', 'medium', 'low'] as Priority[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPriority(p)}
              className={`flex-1 py-1 rounded-lg text-xs font-medium transition ${
                priority === p ? PRIORITY_BADGE[p] : 'bg-zinc-100 dark:bg-zinc-700 text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-600'
              }`}
            >
              {PRIORITY_LABEL[p]}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            type="time"
            value={dueTime}
            onChange={(event) => setDueTime(event.target.value)}
            aria-label="완료 시간"
            className="accent-focus min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-xs text-zinc-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-300"
          />
          <TodoCalendarSelect calendars={calendars} value={calendarId} onChange={setCalendarId} />
        </div>
        {!writable && <p role="alert" className="text-xs text-red-600 dark:text-red-400">편집할 수 있는 캘린더를 선택하세요.</p>}
      </form>

      {/* 투두 목록 */}
      <div>
        {dayTodos.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-zinc-300 dark:text-zinc-600">
            <svg className="w-10 h-10 mb-2 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <p className="text-[10px]">이 날짜에 할 일이 없습니다</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {dayTodos.map((todo) => {
              const calendar = calendars.find((item) => item.id === todo.calendarId)
              const readOnly = calendar?.role === 'VIEWER'
              return (
                <li
                  key={todo.id}
                  className={`flex items-center gap-2 p-2 rounded-xl border transition ${
                    todo.completed
                      ? 'bg-zinc-50 dark:bg-zinc-800/40 border-zinc-100 dark:border-zinc-700/50 opacity-60'
                      : 'bg-white dark:bg-zinc-800 border-zinc-100 dark:border-zinc-700'
                  }`}
                >
                  {/* 체크 */}
                  <button
                    onClick={() => toggleTodo(todo.id)}
                    disabled={readOnly}
                    className={`shrink-0 w-4 h-4 rounded-full border-2 flex items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      todo.completed
                        ? 'accent-bg accent-border'
                        : 'border-zinc-300 dark:border-zinc-500'
                    }`}
                    aria-label={todo.completed ? '완료 취소' : '완료로 표시'}
                  >
                    {todo.completed && (
                      <svg className="w-2.5 h-2.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </button>

                  {/* 제목 */}
                  <button type="button" aria-label={`할 일 상세 ${todo.title}`} onClick={() => setSelectedTodo(todo)}
                    className="min-w-0 flex-1 space-y-1 text-left">
                    <span className={`block break-words text-xs leading-snug ${todo.completed ? 'line-through text-zinc-400 dark:text-zinc-500' : 'text-zinc-700 dark:text-zinc-200'}`}>
                      {todo.title}
                    </span>
                    <TodoCalendarBadge calendar={calendar} />
                  </button>

                  {/* 우선순위 + 삭제 */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {todo.dueTime && (
                      <time className="text-xs font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                        {todo.dueTime}
                      </time>
                    )}
                    <span className={`px-1.5 py-0.5 rounded-md text-xs font-medium ${PRIORITY_BADGE[todo.priority]}`}>
                      {PRIORITY_LABEL[todo.priority]}
                    </span>
                    {!readOnly && <button
                      onClick={() => deleteTodo(todo.id)}
                      className="text-zinc-300 dark:text-zinc-600 hover:text-red-400 transition"
                      aria-label="삭제"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {selectedTodo && <TodoDetailModal todo={selectedTodo} onClose={() => setSelectedTodo(null)} />}
    </section>
  )
}
