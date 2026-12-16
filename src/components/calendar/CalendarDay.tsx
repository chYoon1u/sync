import { isToday, toDateString } from '@/utils/date'
import type { Priority } from '@/types/todo'
import type { DayGroup } from './useDayGroups'

interface Props {
  dateStr: string
  day: number
  isCurrentMonth: boolean
  isSelected: boolean
  group: DayGroup
  calendarNames: Map<string, string>
  onClick: (dateStr: string) => void
}

const PRIORITY_DOT: Record<Priority, string> = {
  high: 'bg-red-500',
  medium: 'bg-amber-400',
  low: 'bg-blue-500',
}

export function CalendarDay({ dateStr, day, isCurrentMonth, isSelected, group, calendarNames, onClick }: Props) {
  const today = isToday(dateStr)
  const isPast = dateStr < toDateString(new Date())
  const { events } = group
  const todos = group.todos.filter((todo) => !todo.calendarId || calendarNames.has(todo.calendarId))
  // 항목이 많은 날짜에도 일정과 할 일이 있으면 각각 최소 한 줄씩 표시한다.
  const visibleEvents = events.slice(0, todos.length ? 1 : 2)
  const visibleTodos = todos.slice(0, 2 - visibleEvents.length)
  const hiddenCount = events.length + todos.length - visibleEvents.length - visibleTodos.length

  return (
    <button
      data-testid={`calendar-day-${dateStr}`}
      aria-pressed={isSelected}
      aria-current={today ? 'date' : undefined}
      onClick={() => onClick(dateStr)}
      className={`flex min-h-0 min-w-0 flex-col items-stretch justify-start overflow-hidden rounded-lg p-1 text-left align-top transition ${
        !isCurrentMonth
          ? 'bg-zinc-50/80 text-zinc-300 dark:bg-zinc-900/40 dark:text-zinc-600'
          : isPast
            ? 'bg-zinc-100/80 text-zinc-400 hover:bg-zinc-200/80 dark:bg-zinc-900/60 dark:text-zinc-500 dark:hover:bg-zinc-700/70'
            : 'bg-white text-zinc-700 hover:bg-zinc-50 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700'
      } ${isSelected ? 'accent-ring' : ''}`}
    >
      <span className="relative mb-0.5 flex shrink-0 justify-center">
        <span className={`flex size-[20px] items-center justify-center rounded-full text-[11px] font-semibold ${today ? 'accent-bg text-white' : ''}`}>
          {day}
        </span>
        {hiddenCount > 0 && (
          <span className="absolute right-0 text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
            +{hiddenCount}
          </span>
        )}
      </span>

      <span className="block min-h-0 space-y-0.5 overflow-hidden">
        {visibleEvents.map((event) => {
          const name = event.calendarId ? calendarNames.get(event.calendarId) ?? '공유' : '개인'
          return (
            <span
              key={event.id}
              title={`${name} · ${event.startTime ?? '종일'} · ${event.title}`}
              className={`flex min-w-0 items-center gap-1 rounded border-l-2 px-1 py-0.5 text-[10px] leading-tight ${
                event.calendarId
                  ? 'border-sky-500 bg-sky-50 text-sky-800 dark:bg-sky-950 dark:text-sky-200'
                  : 'accent-text bg-[var(--accent-soft)] border-[var(--accent)]'
              }`}
            >
              <span className="sr-only">{name} 일정</span>
              {event.startTime && <time className="shrink-0 tabular-nums">{event.startTime}</time>}
              <span className="truncate">{event.title}</span>
            </span>
          )
        })}
        {visibleTodos.map((todo) => (
          <span
            key={todo.id}
            className={`flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-[10px] leading-tight ${
              todo.completed ? 'opacity-50 line-through' : ''
            } ${isPast ? 'bg-zinc-200/70 dark:bg-zinc-700/60' : 'bg-zinc-100 dark:bg-zinc-700/80'}`}
            title={todo.calendarId ? `${calendarNames.get(todo.calendarId)} · ${todo.title}` : todo.title}
          >
            <span className="sr-only">{todo.completed ? '완료한 할 일' : '할 일'}</span>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${PRIORITY_DOT[todo.priority]}`} />
            {todo.calendarId && (
              <span className="max-w-[40%] shrink-0 truncate rounded bg-sky-100 px-1 text-sky-800 dark:bg-sky-950 dark:text-sky-200">
                {calendarNames.get(todo.calendarId)}
              </span>
            )}
            <span className="truncate">{Array.from(todo.title).slice(0, 6).join('')}</span>
          </span>
        ))}
      </span>
    </button>
  )
}
