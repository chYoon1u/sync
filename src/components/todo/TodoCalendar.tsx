import type { SharedCalendar } from '@/types/calendar'

interface SelectProps {
  calendars: SharedCalendar[]
  value: string
  onChange: (calendarId: string) => void
  locked?: boolean
}

export function TodoCalendarSelect({ calendars, value, onChange, locked }: SelectProps) {
  if (!calendars.length && !value) return null
  const unavailable = !!value && !calendars.some((calendar) => calendar.id === value)
  return (
    <label className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
      <span className="shrink-0">캘린더</span>
      <select
        aria-label="할 일 캘린더"
        className="accent-focus min-w-0 flex-1 truncate rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 font-medium text-zinc-700 focus:outline-none disabled:opacity-80 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200"
        value={value}
        disabled={locked}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">개인</option>
        {unavailable && <option value={value} disabled>접근 권한 없음</option>}
        {calendars.map((item) => (
          <option key={item.id} value={item.id} disabled={item.role === 'VIEWER'}>
            {item.name}{item.role === 'VIEWER' ? ' (보기 전용)' : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

export function TodoCalendarBadge({ calendar }: { calendar?: SharedCalendar }) {
  if (!calendar) return null
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-sky-50 px-1.5 py-0.5 align-middle text-[10px] font-medium text-sky-700 dark:bg-sky-950 dark:text-sky-200" title={calendar.name}>
      <svg className="size-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="9" cy="8" r="3.5" />
        <path strokeLinecap="round" d="M2.5 20v-1a6.5 6.5 0 0 1 13 0v1m0-15a3.5 3.5 0 0 1 0 6.5m2 2a6 6 0 0 1 4 5.5v1" />
      </svg>
      <span className="truncate">{calendar.name}</span>
      {calendar.role === 'VIEWER' && <span className="shrink-0">보기 전용</span>}
    </span>
  )
}
