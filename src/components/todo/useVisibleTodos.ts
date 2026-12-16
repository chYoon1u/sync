import { useMemo } from 'react'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useTodoStore } from '@/store/useTodoStore'

export function useVisibleTodos() {
  const todos = useTodoStore((state) => state.todos)
  const calendars = useAgendaStore((state) => state.calendars)
  return useMemo(() => {
    const byId = new Map(calendars.map((calendar) => [calendar.id, calendar]))
    return {
      byId,
      visible: todos.filter((todo) => !todo.calendarId || byId.has(todo.calendarId)),
    }
  }, [todos, calendars])
}
