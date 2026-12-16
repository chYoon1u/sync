import { useMemo } from 'react'
import { useCalendarStore } from '@/store/useCalendarStore'
import { useTodoStore } from '@/store/useTodoStore'
import type { CalendarEvent } from '@/types/calendar'
import type { Todo } from '@/types/todo'

export interface DayGroup {
  todos: Todo[]
  events: CalendarEvent[]
}

export const emptyDay: DayGroup = { todos: [], events: [] }

// 월간 그리드와 날짜 상세에서 동일한 현지 날짜 키와 일정 순서를 사용한다.
export function useDayGroups() {
  const todos = useTodoStore((state) => state.todos)
  const events = useCalendarStore((state) => state.events)
  return useMemo(() => {
    const days = new Map<string, DayGroup>()
    const dayFor = (date: string) => {
      let day = days.get(date)
      if (!day) {
        day = { todos: [], events: [] }
        days.set(date, day)
      }
      return day
    }
    for (const todo of todos) {
      if (todo.dueDate) dayFor(todo.dueDate).todos.push(todo)
    }
    for (const event of events) dayFor(event.date).events.push(event)
    for (const { events } of days.values()) {
      events.sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? ''))
    }
    return days
  }, [todos, events])
}
