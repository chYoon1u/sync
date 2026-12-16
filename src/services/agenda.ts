import type { CalendarEvent, CalendarInvitation, EventDraft, EventRevision, InviteRole, SharedCalendar } from '@/types/calendar'
import type { Todo } from '@/types/todo'
import { csrfHeaders, request } from './session'

interface Agenda {
  userId: string
  todos: Todo[]
  events: CalendarEvent[]
}

// Zustand + Immer preserves references for unmodified rows. A period or a routine
// can change many IDs in a single action, but should still commit atomically.
export function todoChanges(before: Todo[], after: Todo[]) {
  const old = new Map(before.map((todo) => [todo.id, todo]))
  const ids = new Set(after.map((todo) => todo.id))
  const created = after.filter((todo) => !old.has(todo.id))
  const updated = after.filter((todo) => old.has(todo.id) && old.get(todo.id) !== todo)
    .map((todo) => ({ ...todo, baseVersion: old.get(todo.id)!.version }))
  const removed = before.filter((todo) => !ids.has(todo.id))
  const deleted = removed.map((todo) => todo.id)
  const deleteVersions = Object.fromEntries(removed.map((todo) => [todo.id, todo.version]))
  const personal = after.filter((todo) => !todo.calendarId).map((todo) => todo.id)
  const remaining = new Set(personal)
  const natural = [...created, ...before].filter((todo) => remaining.has(todo.id))
  const reordered = personal.some((id, i) => id !== natural[i].id)
  return { created, updated, deleted, deleteVersions, order: reordered ? personal : undefined }
}

export class AgendaError extends Error {
  status: number
  current?: CalendarEvent

  constructor(status: number, message: string, current?: CalendarEvent) {
    super(message)
    this.status = status
    this.current = current
  }
}

export function agendaClient(userId: string, signal: AbortSignal, checkSession: (rejected?: boolean) => void) {
  async function api<T = void>(path: string, method = 'GET', body?: unknown, changeId?: string): Promise<T> {
    try {
      signal.throwIfAborted()
      const headers: Record<string, string> = { 'X-Sync-Account': userId }
      if (changeId) headers['X-Sync-Change-Id'] = changeId
      if (method !== 'GET') Object.assign(headers, await csrfHeaders(signal))
      if (body !== undefined) headers['Content-Type'] = 'application/json'
      const res = await request('/api' + path, { signal, method, headers, body: JSON.stringify(body) })
      if (!res.ok) {
        const error = await res.json().catch(() => null)
        signal.throwIfAborted()
        if (res.status === 401 || res.status === 403) checkSession(res.status === 401)
        throw new AgendaError(res.status, error?.message ?? (res.status === 403
          ? '권한이 없습니다. 계정과 캘린더 권한을 확인해 주세요.'
          : '요청을 처리하지 못했습니다. 다시 시도해 주세요.'), error?.current)
      }
      if (res.status === 204) return (res.headers.has('X-Sync-Replayed') ? 'replayed' : undefined) as T
      return await res.json()
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof AgendaError) throw error
      throw new AgendaError(0, '서버에 연결할 수 없습니다. 연결을 확인해 주세요.')
    }
  }

  return {
    load: async () => {
      const [agenda, calendars, invitations] = await Promise.all([
        api<Agenda>('/agenda'),
        api<SharedCalendar[]>('/calendars'),
        api<CalendarInvitation[]>('/invitations'),
      ])
      signal.throwIfAborted()
      if (agenda.userId !== userId) {
        checkSession(true)
        throw new AgendaError(401, '로그인 계정이 변경되었습니다.')
      }
      return { ...agenda, calendars, invitations }
    },
    saveTodos: (changes: ReturnType<typeof todoChanges>, changeId?: string) =>
      api<void | 'replayed'>('/todos/batch', 'POST', changes, changeId),
    saveEvent: (event: EventDraft & { id?: string }, id?: string, baseVersion?: number, changeId?: string) => id
      ? api<CalendarEvent | void>(`/events/${id}`, 'PUT', { ...event, baseVersion }, changeId)
      : api<CalendarEvent | void>('/events', 'POST', event, changeId),
    removeEvent: (id: string, baseVersion: number, changeId?: string) =>
      api(`/events/${id}?baseVersion=${baseVersion}`, 'DELETE', undefined, changeId),
    getRevisions: (id: string) => api<EventRevision[]>(`/events/${id}/revisions`),
    create: (name: string) => api<{ id: string; name: string }>('/calendars', 'POST', { name }),
    rename: (id: string, name: string) => api(`/calendars/${id}`, 'PATCH', { name }),
    remove: (id: string) => api(`/calendars/${id}`, 'DELETE'),
    invite: (id: string, email: string, role: InviteRole) =>
      api(`/calendars/${id}/invitations`, 'POST', { email, role }),
    respond: (id: string, accept: boolean) => api(`/invitations/${id}/${accept ? 'accept' : 'decline'}`, 'POST'),
    changeRole: (id: string, memberId: string, role: InviteRole) =>
      api(`/calendars/${id}/members/${memberId}`, 'PATCH', { role }),
    removeMember: (id: string, memberId: string) => api(`/calendars/${id}/members/${memberId}`, 'DELETE'),
  }
}
