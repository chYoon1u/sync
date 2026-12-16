import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import type { SharedCalendar } from '@/types/calendar'
import type { Todo, Priority, FilterStatus, RoutineTemplate } from '@/types/todo'
import { addDays, dateRange, localDateKey } from '@/utils/todo'
import { isDayClosed, RolloverPolicy, validCutoff, type RolloverSettings } from '@/services/RolloverPolicy'

// 계정 전환 시 이전 권한을 보관하지 않고, 동작하는 시점의 캘린더를 확인한다.
let resolveCalendars: () => SharedCalendar[] = () => []

export function setTodoCalendarResolver(resolve: () => SharedCalendar[]) {
  resolveCalendars = resolve
}

export function canEditTodo(calendarId?: string, calendars = resolveCalendars()) {
  return !calendarId || calendars.some((item) =>
    item.id === calendarId && (item.role === 'OWNER' || item.role === 'EDITOR'))
}

type TodoChanges = Partial<Omit<Todo, 'id' | 'createdAt' | 'version' | 'routineId'>>

interface TodoStore {
  todos: Todo[]
  routines: RoutineTemplate[]
  dismissedRoutineOccurrences: string[]
  today: string
  rollover: RolloverSettings
  saveRolloverSettings: (enabled: boolean, cutoffTime: string, now?: Date) => void
  rollOverDueTodos: (now?: Date, blocked?: ReadonlySet<string>) => void
  filter: FilterStatus
  isCompact: boolean
  isAlwaysOnTop: boolean
  setFilter: (filter: FilterStatus) => void
  setCompact: (enabled: boolean) => void
  setAlwaysOnTop: (enabled: boolean) => void
  addTodo: (
    title: string,
    priority?: Priority,
    dueDate?: string,
    memo?: string,
    dueTime?: string,
    endDate?: string,
    calendarId?: string
  ) => void
  addRoutine: (routine: Omit<RoutineTemplate, 'id' | 'createdAt'>) => void
  deleteRoutine: (id: string) => void
  materializeRoutines: (fromDate?: string, days?: number) => void
  moveTodoToNextDay: (id: string) => void
  setTodoPeriod: (id: string, endDate: string) => void
  toggleTodo: (id: string) => void
  deleteTodo: (id: string) => void
  updateTodo: (id: string, updates: TodoChanges, options?: { baseVersion?: number; endDate?: string }) => void
  reorderTodo: (sourceId: string, targetId: string) => void
}

export const useTodoStore = create<TodoStore>()(
  persist(
    immer((set, get) => ({
      todos: [],
      routines: [],
      dismissedRoutineOccurrences: [],
      today: localDateKey(),
      rollover: { cutoffTime: '23:00', enabledOn: null },
      saveRolloverSettings: (enabled, cutoffTime, now = new Date()) => {
        if (!validCutoff(cutoffTime)) return
        set((state) => {
          state.rollover.cutoffTime = cutoffTime
          state.rollover.enabledOn = enabled ? state.rollover.enabledOn ?? localDateKey(now) : null
          if (!enabled) delete state.rollover.lateIds
        })
      },
      rollOverDueTodos: (now = new Date(), blocked = new Set()) => {
        const { todos, rollover } = get()
        const policy = new RolloverPolicy(rollover, now)
        if (!policy.due) return
        const ids = policy.select(todos, blocked)
        // 한 번의 변경으로 반영해 계정 동기화에서도 하나의 배치로 전송한다.
        set((state) => {
          for (const todo of state.todos) {
            if (!ids.has(todo.id)) continue
            dismissOccurrence(state.dismissedRoutineOccurrences, todo)
            todo.dueDate = policy.targetDate
          }
          const previous = rollover.lastRun
          const count = previous?.date === policy.throughDate ? previous.count + ids.size : ids.size
          state.rollover.lastRun = { date: policy.throughDate, count }
          delete state.rollover.lateIds
          if (state.rollover.manual && state.rollover.manual.date <= policy.throughDate) {
            delete state.rollover.manual
          }
        })
      },
      filter: 'today',
      isCompact: false,
      isAlwaysOnTop: false,
      setFilter: (filter) =>
        set((state) => {
          state.filter = filter
        }),
      setCompact: (enabled) =>
        set((state) => {
          state.isCompact = enabled
          if (!enabled) state.isAlwaysOnTop = false
        }),
      setAlwaysOnTop: (enabled) =>
        set((state) => {
          state.isAlwaysOnTop = enabled
        }),
      addTodo: (title, priority = 'medium', dueDate, memo, dueTime, endDate, calendarId) =>
        set((state) => {
          if (!canEditTodo(calendarId)) return
          const periodDates = dueDate && endDate ? dateRange(dueDate, endDate) : []
          const dates = periodDates.length > 0 ? periodDates : [dueDate]
          const seriesId = dates.length > 1 ? crypto.randomUUID() : undefined
          const now = new Date()
          const createdAt = now.toISOString()
          const today = localDateKey(now)
          for (const date of [...dates].reverse()) {
            const id = crypto.randomUUID()
            if (!calendarId && date === today) trackLateAddition(state.rollover, today, id)
            state.todos.unshift({
              id,
              calendarId,
              title,
              completed: false,
              priority,
              dueDate: date,
              dueTime,
              memo,
              seriesId,
              createdAt,
            })
          }
        }),
      addRoutine: (routine) =>
        set((state) => {
          const template: RoutineTemplate = {
            ...routine,
            id: crypto.randomUUID(),
            createdAt: new Date().toISOString(),
          }
          state.routines.unshift(template)
          const dates = template.scheduledDate
            ? [template.scheduledDate]
            : dateRange(localDateKey(), addDays(localDateKey(), 89)).filter((date) =>
                template.weekdays.includes(new Date(`${date}T12:00:00`).getDay())
              )
          const today = localDateKey()
          for (const date of [...dates].reverse()) {
            const todo = createRoutineTodo(template, date)
            if (date === today) trackLateAddition(state.rollover, today, todo.id)
            state.todos.unshift(todo)
          }
        }),
      deleteRoutine: (id) =>
        set((state) => {
          state.routines = state.routines.filter((routine) => routine.id !== id)
        }),
      materializeRoutines: (fromDate = localDateKey(), days = 90) =>
        set((state) => {
          const endDate = addDays(fromDate, days - 1)
          for (const routine of state.routines) {
            const dates = routine.scheduledDate
              ? routine.scheduledDate >= fromDate && routine.scheduledDate <= endDate
                ? [routine.scheduledDate]
                : []
              : dateRange(fromDate, endDate).filter((date) =>
                  routine.weekdays.includes(new Date(`${date}T12:00:00`).getDay())
                )
            for (const date of dates) {
              const exists = state.todos.some(
                (todo) => todo.routineId === routine.id && todo.dueDate === date
              )
              const occurrenceKey = `${routine.id}:${date}`
              if (!exists && !state.dismissedRoutineOccurrences.includes(occurrenceKey)) {
                state.todos.push(createRoutineTodo(routine, date))
              }
            }
          }
        }),
      moveTodoToNextDay: (id) =>
        set((state) => {
          const todo = state.todos.find((item) => item.id === id)
          if (todo?.dueDate && !todo.completed && canEditTodo(todo.calendarId)) {
            if (!todo.calendarId) {
              const date = localDateKey()
              if (state.rollover.manual?.date !== date) state.rollover.manual = { date, ids: [] }
              if (!state.rollover.manual.ids.includes(id)) state.rollover.manual.ids.push(id)
              dismissOccurrence(state.dismissedRoutineOccurrences, todo)
            }
            todo.dueDate = addDays(todo.dueDate, 1)
          }
        }),
      setTodoPeriod: (id, endDate) =>
        set((state) => {
          const todo = state.todos.find((item) => item.id === id)
          if (todo && canEditTodo(todo.calendarId)) extendPeriod(state.todos, todo, endDate)
        }),
      toggleTodo: (id) =>
        set((state) => {
          const todo = state.todos.find((t) => t.id === id)
          if (todo && canEditTodo(todo.calendarId)) todo.completed = !todo.completed
        }),
      deleteTodo: (id) =>
        set((state) => {
          const todo = state.todos.find((item) => item.id === id)
          if (!todo || !canEditTodo(todo.calendarId)) return
          dismissOccurrence(state.dismissedRoutineOccurrences, todo)
          state.todos = state.todos.filter((t) => t.id !== id)
        }),
      updateTodo: (id, updates, options) =>
        set((state) => {
          const todo = state.todos.find((t) => t.id === id)
          if (!todo || !canEditTodo(todo.calendarId)) return
          if (options && 'baseVersion' in options && todo.version !== options.baseVersion) return
          if ('calendarId' in updates && updates.calendarId !== todo.calendarId) {
            if (todo.calendarId || todo.routineId || !canEditTodo(updates.calendarId)) return
          }
          if ('dueDate' in updates && updates.dueDate !== todo.dueDate) {
            dismissOccurrence(state.dismissedRoutineOccurrences, todo)
          }
          Object.assign(todo, updates)
          if (options?.endDate) extendPeriod(state.todos, todo, options.endDate)
        }),
      reorderTodo: (sourceId, targetId) =>
        set((state) => {
          // 공유 항목은 제자리에 두고 개인 항목 사이의 순서만 변경한다.
          const personal = state.todos.filter((todo) => !todo.calendarId)
          const sourceIndex = personal.findIndex((todo) => todo.id === sourceId)
          const targetIndex = personal.findIndex((todo) => todo.id === targetId)
          if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex) return
          const [moved] = personal.splice(sourceIndex, 1)
          personal.splice(targetIndex, 0, moved)
          let index = 0
          state.todos = state.todos.map((todo) => todo.calendarId ? todo : personal[index++])
        }),
    })),
    {
      name: 'todo-store',
      partialize: (s) => ({
        todos: s.todos,
        routines: s.routines,
        dismissedRoutineOccurrences: s.dismissedRoutineOccurrences,
        rollover: s.rollover,
        isCompact: s.isCompact,
        isAlwaysOnTop: s.isAlwaysOnTop,
      }),
    }
  )
)

// 오프라인 작성 시각과 서버 저장 시각이 다를 수 있어 생성 시점의 ID를 보관한다.
function trackLateAddition(rollover: RolloverSettings, today: string, id: string) {
  if (!isDayClosed(rollover, today)) return
  rollover.lateIds ??= []
  rollover.lateIds.push(id)
}

function dismissOccurrence(dismissed: string[], todo: Todo) {
  if (!todo.routineId || !todo.dueDate) return
  const key = `${todo.routineId}:${todo.dueDate}`
  if (!dismissed.includes(key)) dismissed.push(key)
}

function extendPeriod(todos: Todo[], todo: Todo, endDate: string) {
  if (!todo.dueDate || endDate <= todo.dueDate) return
  const seriesId = todo.seriesId ?? crypto.randomUUID()
  todo.seriesId = seriesId
  const existingDates = new Set(todos
    .filter((item) => item.seriesId === seriesId && item.calendarId === todo.calendarId)
    .map((item) => item.dueDate))
  for (const date of dateRange(addDays(todo.dueDate, 1), endDate)) {
    if (existingDates.has(date)) continue
    todos.push({
      ...todo,
      id: crypto.randomUUID(),
      version: undefined,
      completed: false,
      dueDate: date,
      createdAt: new Date().toISOString(),
    })
  }
}

function createRoutineTodo(routine: RoutineTemplate, dueDate: string): Todo {
  return {
    id: crypto.randomUUID(),
    title: routine.title,
    completed: false,
    priority: routine.priority,
    dueDate,
    dueTime: routine.dueTime,
    memo: routine.memo,
    routineId: routine.id,
    createdAt: new Date().toISOString(),
  }
}
