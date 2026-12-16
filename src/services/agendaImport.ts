import { todoChanges } from './agenda'
import type { agendaDisk } from './agendaLocal'
import type { Todo } from '@/types/todo'
import type { CalendarEvent } from '@/types/calendar'

export function importSources(userId: string) {
  return ['', `sync:${userId}:`].map(prefix => {
    const read = (key: string) => JSON.parse(localStorage.getItem(prefix + key) ?? 'null')?.state
    const done = (key: string) => `sync:${userId}:imported:${prefix || 'guest:'}${key}`
    const todos: Todo[] = read('todo-store')?.todos ?? []
    const events: CalendarEvent[] = read('calendar-store')?.events ?? []
    return {
      userId, done, label: prefix ? '이 계정의 이전 저장본' : '게스트 자료',
      todos: todos.filter(t => t.id && !t.calendarId && !localStorage.getItem(done('todo:' + t.id))),
      events: events.filter(e => e.id && !e.calendarId && !e.deletedAt && !localStorage.getItem(done('event:' + e.id))),
    }
  }).filter(source => source.todos.length || source.events.length)
}

export type ImportSource = ReturnType<typeof importSources>[number]

// A retry after a crash, a concurrent import, or restoring the original files
// addresses the same item, even if this browser has lost its import markers.
async function stableId(key: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))
  bytes[6] = (bytes[6] & 15) | 128
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export async function enqueueImport(source: ImportSource, disk: ReturnType<typeof agendaDisk>, signal: AbortSignal) {
  for (const todo of source.todos) {
    const key = source.done('todo:' + todo.id)
    const id = await stableId(key)
    signal.throwIfAborted()
    if (localStorage.getItem(key)) continue
    const row = { ...todo, id, version: undefined, calendarId: undefined, routineId: undefined }
    disk.append({ type: 'todos', batch: todoChanges([], [row]) }, id, key)
  }
  for (const event of source.events) {
    const key = source.done('event:' + event.id)
    const id = await stableId(key)
    signal.throwIfAborted()
    if (localStorage.getItem(key)) continue
    const { title, date, startTime, endTime, color, description } = event
    disk.append({ type: 'event', id, draft: { title, date, startTime, endTime, color, description } }, id, key)
  }
}
