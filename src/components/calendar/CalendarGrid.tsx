import { useMemo } from 'react'
import { buildCalendarGrid } from '@/utils/date'
import { CalendarDay } from './CalendarDay'
import { useAgendaStore } from '@/store/useAgendaStore'
import { emptyDay, useDayGroups } from './useDayGroups'

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const

interface Props {
  year: number
  month: number
  selectedDate: string
  onSelectDate: (dateStr: string) => void
}

export function CalendarGrid({ year, month, selectedDate, onSelectDate }: Props) {
  const days = useDayGroups()
  const calendars = useAgendaStore((state) => state.calendars)
  const names = useMemo(() => new Map(calendars.map((c) => [c.id, c.name])), [calendars])
  const cells = useMemo(() => buildCalendarGrid(year, month), [year, month])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="grid shrink-0 grid-cols-7 gap-1">
        {WEEKDAYS.map((day, index) => (
          <div
            key={day}
            className={`py-2 text-center text-xs font-semibold ${
              index === 0
                ? 'text-red-400'
                : index === 6
                  ? 'text-blue-400'
                  : 'text-zinc-400 dark:text-zinc-500'
            }`}
          >
            {day}
          </div>
        ))}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 gap-1">
        {cells.map((cell) => (
          <CalendarDay
            key={cell.dateStr}
            dateStr={cell.dateStr}
            day={cell.day}
            isCurrentMonth={cell.isCurrentMonth}
            isSelected={cell.dateStr === selectedDate}
            group={days.get(cell.dateStr) ?? emptyDay}
            calendarNames={names}
            onClick={onSelectDate}
          />
        ))}
      </div>
    </div>
  )
}
