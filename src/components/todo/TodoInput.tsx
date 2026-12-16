import { useState } from 'react'
import { isDayClosed } from '@/services/RolloverPolicy'
import { useAgendaStore } from '@/store/useAgendaStore'
import { canEditTodo, useTodoStore } from '@/store/useTodoStore'
import type { Priority } from '@/types/todo'
import { addDays } from '@/utils/todo'
import { RoutinePanel } from './RoutinePanel'
import { TodoCalendarSelect } from './TodoCalendar'

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'high', label: '높음' },
  { value: 'medium', label: '중간' },
  { value: 'low', label: '낮음' },
]

const PRIORITY_SELECTED: Record<Priority, string> = {
  high: 'bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-400',
  medium: 'bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-400',
  low: 'bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-400',
}

export function TodoInput() {
  const addTodo = useTodoStore((state) => state.addTodo)
  const calendars = useAgendaStore((state) => state.calendars)
  const [calendarId, setCalendarId] = useState('')
  const writable = canEditTodo(calendarId, calendars)
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState<Priority>('medium')
  const today = useTodoStore((state) => state.today)
  const closed = useTodoStore((state) => isDayClosed(state.rollover, state.today))
  const [selectedDate, setDueDate] = useState<string>()
  const afterCutoff = !calendarId && closed
  const dueDate = selectedDate ?? (afterCutoff ? addDays(today, 1) : today)
  const [dueTime, setDueTime] = useState('')
  const [endDate, setEndDate] = useState('')
  const spansDays = !!endDate && endDate > dueDate
  const [isRoutineOpen, setRoutineOpen] = useState(false)

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed || !writable) return
    addTodo(
      trimmed,
      priority,
      dueDate || undefined,
      undefined,
      dueTime || undefined,
      endDate || undefined,
      calendarId || undefined
    )
    setTitle('')
    setDueDate(undefined)
    setPriority('medium')
    setDueTime('')
    setEndDate('')
    setCalendarId('')
  }

  return (
    <div className="space-y-2 rounded-2xl border border-zinc-100 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-800">
      <form onSubmit={handleSubmit} className="space-y-2">
        <div className="flex min-w-0 gap-2">
          <input
            type="text"
            maxLength={500}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="할 일을 입력하세요"
            className="accent-focus min-w-0 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-800 placeholder-zinc-400 transition focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100"
          />
          <button
            type="submit"
            disabled={!title.trim() || !writable}
            className="accent-bg accent-bg-hover flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white transition disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="투두 추가"
            title="투두 추가"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex shrink-0 items-center gap-1.5">
            {PRIORITIES.map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => setPriority(item.value)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  priority === item.value
                    ? PRIORITY_SELECTED[item.value]
                    : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200 dark:bg-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-600'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          {(calendars.length > 0 || calendarId) && (
            <div className="ml-auto flex min-w-0 max-w-64 flex-1">
              <TodoCalendarSelect calendars={calendars} value={calendarId} onChange={setCalendarId} />
            </div>
          )}
        </div>
        {!writable && <p role="alert" className="text-xs text-red-600 dark:text-red-400">편집할 수 있는 캘린더를 선택하세요.</p>}

        {afterCutoff && !spansDays && (selectedDate === undefined || selectedDate === today) && (
          <p role="status" className="break-keep text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            {selectedDate === today
              ? '오늘로 지정한 할 일은 자정까지 끝내지 않으면 내일로 이월됩니다.'
              : '오늘 이월이 끝나 기본 날짜가 내일로 바뀌었습니다. 내일 할 일은 All Dates에서 볼 수 있습니다.'}
          </p>
        )}
        <div className="grid min-w-0 grid-cols-2 gap-1.5">
          <input
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            aria-label="시작 날짜"
            className="accent-focus min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] text-zinc-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-300"
          />
          <input
            type="time"
            value={dueTime}
            onChange={(event) => setDueTime(event.target.value)}
            aria-label="완료 시간"
            className="accent-focus min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] text-zinc-600 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-300"
          />
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <label className="text-[10px] text-zinc-400">
            기간 종료일
            <input
              type="date"
              min={dueDate}
              value={endDate}
              onChange={(event) => {
                // 입력 중에 마감 시각이 지나도 선택한 기간의 시작일을 유지한다.
                if (event.target.value && selectedDate === undefined) setDueDate(dueDate)
                setEndDate(event.target.value)
              }}
              className="mt-0.5 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] text-zinc-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-300"
            />
          </label>
          <button
            type="button"
            onClick={() => setRoutineOpen((open) => !open)}
            className="self-end rounded-lg bg-zinc-100 py-1 text-[11px] font-medium text-zinc-500 hover:bg-zinc-200 dark:bg-zinc-700 dark:text-zinc-300"
          >
            {isRoutineOpen ? '루틴 닫기' : '루틴 관리'}
          </button>
        </div>
      </form>
      {isRoutineOpen && <RoutinePanel />}
    </div>
  )
}
