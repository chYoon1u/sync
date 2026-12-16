import { useState } from 'react'
import { useCalendarStore } from '@/store/useCalendarStore'
import { SharingPanel } from '@/components/sharing/SharingPanel'
import { toDateString } from '@/utils/date'
import { CalendarHeader } from './CalendarHeader'
import { CalendarGrid } from './CalendarGrid'
import { DayDetail } from './DayDetail'

function monthOf(dateStr: string) {
  const date = new Date(`${dateStr}T00:00:00`)
  return { year: date.getFullYear(), month: date.getMonth() }
}

export function CalendarView() {
  const { selectedDate, setSelectedDate, isCollapsed, setCollapsed } = useCalendarStore()
  const [isDetailOpen, setDetailOpen] = useState(false)
  const [isSharingOpen, setSharingOpen] = useState(false)
  const [viewDate, setViewDate] = useState(() => monthOf(selectedDate))

  const moveMonth = (delta: number) => {
    setDetailOpen(false)
    const target = new Date(viewDate.year, viewDate.month + delta, 1)
    setViewDate({ year: target.getFullYear(), month: target.getMonth() })
  }

  const handleSelectDate = (date: string) => {
    setSelectedDate(date)
    setViewDate(monthOf(date))
    setDetailOpen(true)
  }

  if (isCollapsed) {
    return (
      <button
        onClick={() => setCollapsed(false)}
        className="accent-hover flex h-full w-full flex-col items-center justify-center gap-3 rounded-xl text-zinc-400 transition"
        aria-label="캘린더 펼치기"
        title="캘린더 펼치기"
      >
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5h6M9 9h6m-6 4h4m-7 8h12a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2Z" />
        </svg>
        <span className="[writing-mode:vertical-rl] text-xs font-semibold tracking-widest">캘린더 펼치기</span>
      </button>
    )
  }

  return (
    <div className="relative flex h-full min-w-0 flex-col gap-3">
      <CalendarHeader
        year={viewDate.year}
        month={viewDate.month}
        onPrev={() => moveMonth(-1)}
        onNext={() => moveMonth(1)}
        onToday={() => handleSelectDate(toDateString(new Date()))}
        onShare={() => setSharingOpen(true)}
        onCollapse={() => setCollapsed(true)}
      />
      <div className="flex min-h-0 flex-1 gap-4">
        <CalendarGrid
          year={viewDate.year}
          month={viewDate.month}
          selectedDate={selectedDate}
          onSelectDate={handleSelectDate}
        />
        {isDetailOpen && (
          <div
            key={selectedDate}
            role="dialog"
            aria-label="날짜 상세"
            className="w-[330px] shrink-0 border-l border-zinc-200 pl-4 text-left dark:border-zinc-700"
          >
            <DayDetail
              selectedDate={selectedDate}
              onSelectDate={handleSelectDate}
              onClose={() => setDetailOpen(false)}
            />
          </div>
        )}
      </div>
      {isSharingOpen && <SharingPanel onClose={() => setSharingOpen(false)} />}
    </div>
  )
}
