import type { agendaClient, todoChanges } from './agenda'
import type { EventDraft } from '@/types/calendar'
import type { Todo } from '@/types/todo'

export type AgendaClient = ReturnType<typeof agendaClient>
export type Snapshot = Awaited<ReturnType<AgendaClient['load']>>
export type Mutation =
  | { type: 'todos'; batch: ReturnType<typeof todoChanges> }
  | { type: 'event'; id: string; draft: EventDraft; baseVersion?: number }
  | { type: 'deleteEvent'; id: string; baseVersion: number }

export interface Pending {
  userId: string
  changeId: string
  sequence: number
  mutation: Mutation
  failure?: string
  importKey?: string
}

// Keep one key per request. A tab that acknowledges an earlier request must
// never erase another tab's later edits by overwriting the entire outbox.
export function agendaDisk(userId: string) {
  const cache = `sync:${userId}:agenda-v1`
  const prefix = `sync:${userId}:pending:`
  function list() {
    const entries: Pending[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key?.startsWith(prefix)) continue
      const entry: Pending | null = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (!entry) continue // acknowledged by another tab
      if (entry.userId !== userId || key !== prefix + entry.changeId || !entry.mutation) {
        throw new Error('동기화 대기 자료를 확인할 수 없습니다.')
      }
      entries.push(entry)
    }
    return entries.sort((a, b) => a.sequence - b.sequence || a.changeId.localeCompare(b.changeId))
  }
  function append(mutation: Mutation, changeId: string = crypto.randomUUID(), importKey?: string) {
    const existing = localStorage.getItem(prefix + changeId)
    if (existing) return
    const sequence = Math.max(Date.now(), (list().at(-1)?.sequence ?? 0) + 1)
    const entry: Pending = { userId, changeId, sequence, mutation, importKey }
    localStorage.setItem(prefix + changeId, JSON.stringify(entry))
  }
  return {
    prefix, list, append,
    reject(entry: Pending, failure: string) {
      if (localStorage.getItem(prefix + entry.changeId)) {
        localStorage.setItem(prefix + entry.changeId, JSON.stringify({ ...entry, failure }))
      }
    },
    remove(entry: Pending) {
      localStorage.removeItem(prefix + entry.changeId)
    },
    read(): Snapshot | undefined {
      const value = JSON.parse(localStorage.getItem(cache) ?? 'null')
      if (value?.userId === userId && Array.isArray(value.todos) && Array.isArray(value.events)
        && Array.isArray(value.calendars)) return value
    },
    save({ todos, events, calendars }: Snapshot) {
      // Membership lists, e-mail addresses and pending invitations are online only.
      const minimal = calendars.map(({ id, role, name }) => ({ id, role, name, members: [], pending: [] }))
      localStorage.setItem(cache, JSON.stringify({ userId, todos, events, calendars: minimal, invitations: [] }))
    },
  }
}

export function sendChange(client: AgendaClient, { mutation, changeId }: Pending) {
  switch (mutation.type) {
    case 'todos': return client.saveTodos(mutation.batch, changeId)
    case 'deleteEvent': return client.removeEvent(mutation.id, mutation.baseVersion, changeId)
    case 'event': return mutation.baseVersion
      ? client.saveEvent(mutation.draft, mutation.id, mutation.baseVersion, changeId)
      : client.saveEvent({ ...mutation.draft, id: mutation.id }, undefined, undefined, changeId)
  }
}

export function targets(mutation: Mutation) {
  if (mutation.type !== 'todos') return ['event:' + mutation.id]
  const { created, updated, deleted, order } = mutation.batch
  return [...created.map(t => t.id), ...updated.map(t => t.id), ...deleted, ...(order ?? [])]
}

// After a conflict, even a later edit whose predicted version happens to match
// the remote version must wait for the user's decision. Other rows can sync.
export function partition(entries: Pending[]) {
  const blocked = new Set<string>()
  const conflicts: Pending[] = []
  const active: Pending[] = []
  for (const entry of entries) {
    const ids = targets(entry.mutation)
    if (entry.failure || ids.some(id => blocked.has(id))) {
      ids.forEach(id => blocked.add(id))
      conflicts.push(entry)
    } else active.push(entry)
  }
  return { active, conflicts }
}

// Resolve the first conflict together with all dependent edits. A later
// independent conflict stays in the outbox for a separate decision.
export function firstConflict(conflicts: Pending[]) {
  const affected = new Set<string>()
  const selected = new Set<Pending>()
  let size: number
  do {
    size = selected.size
    for (const entry of conflicts) {
      if (selected.has(entry)) continue
      const keys = targets(entry.mutation)
      if (selected.size && !keys.some(key => affected.has(key))) continue
      selected.add(entry)
      keys.forEach(key => affected.add(key))
    }
  } while (selected.size > size)
  return { entries: conflicts.filter(entry => selected.has(entry)), singleTarget: affected.size === 1 }
}

function projectTodos(todos: Todo[], batch: ReturnType<typeof todoChanges>): Todo[] {
  const updated = new Map(batch.updated.map(({ baseVersion, ...todo }) =>
    [todo.id, { ...todo, version: (baseVersion ?? 0) + 1 }]))
  const removed = new Set([...batch.deleted, ...batch.created.map(t => t.id)])
  const rows = [
    ...batch.created.map(todo => ({ ...todo, version: 1 })),
    ...todos.filter(t => !removed.has(t.id)).map(t => updated.get(t.id) ?? t),
  ]
  if (batch.order) {
    const rank = new Map(batch.order.map((id, i) => [id, i]))
    rows.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
  }
  return rows
}

export function project(snapshot: Snapshot, entries: Pending[]): Snapshot {
  let { todos, events } = snapshot
  const allowed = new Set(snapshot.calendars.filter(c => c.role !== 'VIEWER').map(c => c.id))
  for (const { mutation } of entries) {
    if (mutation.type === 'todos') {
      const { created, updated } = mutation.batch
      if ([...created, ...updated].some(t => t.calendarId && !allowed.has(t.calendarId))) continue
      todos = projectTodos(todos, mutation.batch)
    } else {
      const { id } = mutation
      if (mutation.type === 'deleteEvent') events = events.filter(e => e.id !== id)
      else {
        const { draft, baseVersion } = mutation
        if (draft.calendarId && !allowed.has(draft.calendarId)) continue
        if (baseVersion && !events.some(e => e.id === id)) continue
        const event = { ...draft, id, version: (baseVersion ?? 0) + 1 }
        events = [...events.filter(e => e.id !== id), event]
      }
    }
  }
  return { ...snapshot, todos, events }
}
