import { create } from 'zustand'
import { AgendaError, agendaClient, todoChanges } from '@/services/agenda'
import { watchAgenda, type SyncStatus } from '@/services/agendaLive'
import type { CalendarInvitation, EventDraft, EventRevision, InviteRole, SharedCalendar } from '@/types/calendar'
import type { Todo } from '@/types/todo'
import { useCalendarStore } from './useCalendarStore'
import { useTodoStore, setTodoCalendarResolver } from './useTodoStore'
import { getWorkspaceSignal } from './workspace'
import { agendaDisk, firstConflict, project, partition, sendChange, type AgendaClient, type Mutation, type Pending, type Snapshot } from '@/services/agendaLocal'
import { enqueueImport, type ImportSource } from '@/services/agendaImport'

interface AgendaStore {
  userId: string | null
  ready: boolean
  syncStatus: SyncStatus
  busy: boolean
  saving: boolean
  loadError: string | null
  saveError: string | null
  calendars: SharedCalendar[]
  invitations: CalendarInvitation[]
  connect: (userId: string, checkSession: (rejected?: boolean) => void) => void
  refresh: () => Promise<void>
  retrySave: () => void
  offline: boolean
  storageError: string | null
  pending: number
  conflicts: Pending[]
  resolveConflict: (ids: string[], replacement?: Mutation) => void
  importLocal: (source: ImportSource) => Promise<void>
  saveEvent: (event: EventDraft, id?: string, baseVersion?: number) => Promise<void>
  removeEvent: (id: string, baseVersion?: number) => Promise<void>
  getRevisions: (id: string) => Promise<EventRevision[]>
  createCalendar: (name: string) => Promise<{ id: string; name: string }>
  renameCalendar: (id: string, name: string) => Promise<void>
  removeCalendar: (id: string) => Promise<void>
  invite: (calendarId: string, email: string, role: InviteRole) => Promise<void>
  respond: (id: string, accept: boolean) => Promise<void>
  changeRole: (calendarId: string, memberId: string, role: InviteRole) => Promise<void>
  removeMember: (calendarId: string, memberId: string) => Promise<void>
}

const initial = {
  syncStatus: 'connecting' as const,
  offline: false, storageError: null, pending: 0, conflicts: [],
  userId: null, ready: false, busy: false, saving: false, loadError: null, saveError: null,
  calendars: [], invitations: [],
}

function message(error: unknown) {
  return error instanceof Error ? error.message : '요청을 완료하지 못했습니다.'
}

type Connection = {
  client: AgendaClient
  disk: ReturnType<typeof agendaDisk>
  signal: AbortSignal
  confirmed?: Snapshot
  displayed: Todo[]
  pendingRefresh: boolean
  revision: number
}

const diskError = '기기 저장 공간을 확인해 주세요. 새 변경을 저장할 수 없습니다.'

export const useAgendaStore = create<AgendaStore>((set, get) => {
  let connection: Connection | undefined

  function finish(flags: { busy: false } | { saving: false }) {
    set(flags)
    if (connection?.pendingRefresh && !get().busy && !get().saving) void get().refresh()
  }

  function cache(current: Connection, snapshot: Snapshot) {
    current.confirmed = snapshot
    try {
      current.disk.save(snapshot)
      set({ storageError: null })
    } catch {
      set({ storageError: diskError })
    }
  }

  function display(current: Connection) {
    if (!current.confirmed) return
    const { active, conflicts } = partition(current.disk.list())
    const { todos, events, calendars, invitations } = project(current.confirmed, active)
    current.displayed = todos
    useTodoStore.setState({ todos })
    useCalendarStore.setState({ events })
    set({ ready: true, calendars, invitations, pending: active.length, conflicts })
  }

  async function load(current: Connection) {
    current.pendingRefresh = false
    const revision = current.revision
    try {
      const snapshot = await current.client.load()
      if (connection !== current || revision !== current.revision) return
      cache(current, snapshot)
      set({ loadError: null, offline: false })
    } catch (error) {
      if (connection !== current || revision !== current.revision) return
      if (error instanceof AgendaError && [401, 403].includes(error.status)) {
        set({ loadError: message(error) })
        return
      }
      current.confirmed ??= current.disk.read()
      set({ loadError: message(error), offline: true })
    }
    display(current)
  }

  // Record first, then send the exact stored payload. Never advance a base
  // version on a server rejection, even when a newer snapshot is available.
  async function drain(current: Connection, formChange?: string) {
    for (;;) {
      current.signal.throwIfAborted()
      const entry = partition(current.disk.list()).active[0]
      if (!entry) return
      let replayed: boolean
      try {
        const result = await sendChange(current.client, entry)
        replayed = result === 'replayed' || (entry.mutation.type === 'event' && !result)
      } catch (error) {
        current.signal.throwIfAborted()
        if (!(error instanceof AgendaError) || error.status === 0 || error.status >= 500
            || [401, 408, 429].includes(error.status)) {
          set({ saveError: message(error), offline: true })
          return
        }
        current.revision++
        if (formChange === entry.changeId) {
          // The open event form already owns the editable draft and comparison UI.
          current.disk.remove(entry)
          await load(current)
          throw error
        }
        current.disk.reject(entry, message(error))
        current.pendingRefresh = true
        continue
      }
      current.signal.throwIfAborted()
      current.revision++
      // A replay may already have been superseded by another editor. It is
      // only an acknowledgement, never a source of fresh row contents.
      if (replayed) current.pendingRefresh = true
      else if (current.confirmed) cache(current, project(current.confirmed, [entry]))
      current.disk.remove(entry)
      if (entry.importKey?.startsWith(`sync:${entry.userId}:imported:`)) {
        try { localStorage.setItem(entry.importKey, entry.changeId) }
        catch { set({ storageError: diskError }) }
      }
      display(current)
    }
  }

  async function flush(current: Connection, formChange?: string) {
    if (get().saving || !current.confirmed || get().offline) return
    set({ saving: true, saveError: null })
    try {
      const run = () => drain(current, formChange)
      if (navigator.locks) {
        await navigator.locks.request('sync-agenda:' + current.confirmed.userId, { signal: current.signal }, run)
      } else await run()
    } catch (error) {
      if (connection !== current) return
      if (formChange) throw error
      set({ saveError: message(error) })
    } finally {
      if (connection === current) {
        try { display(current) }
        catch { set({ storageError: diskError }) }
        finally { finish({ saving: false }) }
      }
    }
  }

  async function editEvent(mutation: Mutation) {
    const current = connection
    if (!current?.confirmed) throw new Error('로그인 상태를 확인해 주세요.')
    const changeId = crypto.randomUUID()
    try {
      current.disk.append(mutation, changeId)
    } catch {
      throw new Error(diskError)
    }
    if (get().offline || get().saving || !navigator.onLine) {
      if (!navigator.onLine) set({ offline: true })
      display(current)
      return
    }
    await flush(current, changeId)
    current.signal.throwIfAborted()
    if (!get().offline) await get().refresh()
  }

  async function change<T>(action: (client: AgendaClient) => Promise<T>): Promise<T> {
    const current = connection
    if (!current || !get().ready) throw new Error('로그인 상태를 확인해 주세요.')
    if (get().busy) throw new Error('이전 요청이 끝난 뒤 다시 시도해 주세요.')
    set({ busy: true })
    try {
      const result = await action(current.client)
      current.signal.throwIfAborted()
      await load(current)
      current.signal.throwIfAborted()
      return result
    } catch (error) {
      if (connection === current && error instanceof AgendaError && [403, 404, 409].includes(error.status)) {
        await load(current)
      }
      throw error
    } finally {
      if (connection === current) finish({ busy: false })
    }
  }

  return {
    ...initial,
    connect: (userId, checkSession) => {
      if (get().userId === userId) return
      const signal = getWorkspaceSignal()
      const current: Connection = {
        client: agendaClient(userId, signal, checkSession), disk: agendaDisk(userId), signal,
        displayed: useTodoStore.getState().todos, pendingRefresh: false, revision: 0,
      }
      connection = current
      set({ ...initial, userId })
      const unsubscribe = useTodoStore.subscribe(({ todos }, previous) => {
        if (connection !== current || !get().ready || todos === previous.todos || todos === current.displayed) return
        const batch = todoChanges(current.displayed, todos)
        if (!batch.created.length && !batch.updated.length && !batch.deleted.length && !batch.order) return
        try {
          current.disk.append({ type: 'todos', batch })
        } catch {
          // 재시도할 수 있도록 날짜 변경과 함께 기록한 이월 처리일과 루틴 제외 목록도 되돌린다.
          useTodoStore.setState({
            todos: current.displayed,
            rollover: previous.rollover,
            dismissedRoutineOccurrences: previous.dismissedRoutineOccurrences,
          })
          set({ storageError: diskError })
          return
        }
        display(current)
        if (!navigator.onLine) set({ offline: true })
        else void flush(current)
      })
      const onStorage = (event: StorageEvent) => {
        if (event.key?.startsWith(current.disk.prefix) && !event.newValue) void get().refresh()
      }
      window.addEventListener('storage', onStorage)
      signal.addEventListener('abort', () => {
        unsubscribe()
        window.removeEventListener('storage', onStorage)
        if (connection === current) {
          connection = undefined
          set(initial)
        }
      }, { once: true })
      watchAgenda(userId, signal, () => void get().refresh(), (syncStatus) => set({ syncStatus }), checkSession)
      void get().refresh()
    },
    refresh: async () => {
      const current = connection
      if (!current) return
      if (get().busy || get().saving) {
        current.pendingRefresh = true
        return
      }
      set({ busy: true })
      try {
        await load(current)
        if (connection === current && !get().loadError && get().pending) {
          await flush(current)
          if (connection === current && !get().saveError) await load(current)
        }
      } catch {
        if (connection === current) set({ loadError: diskError })
      } finally {
        if (connection === current) finish({ busy: false })
      }
    },
    retrySave: () => {
      if (!connection) return
      set({ offline: false })
      void flush(connection)
    },
    resolveConflict: (ids, replacement) => {
      const current = connection
      if (!current || get().saving) return
      const { entries: conflicts } = firstConflict(partition(current.disk.list()).conflicts)
      if (conflicts.length !== ids.length || conflicts.some(e => !ids.includes(e.changeId))) {
        display(current)
        return
      }
      try {
        if (replacement) current.disk.append(replacement)
      } catch {
        set({ storageError: diskError })
        return
      }
      for (const entry of conflicts) current.disk.remove(entry)
      display(current)
      void get().refresh()
    },
    importLocal: async (source) => {
      const current = connection
      if (!current || current.confirmed?.userId !== source.userId) throw new Error('로그인 계정을 확인해 주세요.')
      try {
        await enqueueImport(source, current.disk, current.signal)
      } finally {
        if (connection === current) {
          display(current)
          void flush(current)
        }
      }
    },
    saveEvent: async (event, id, baseVersion) => {
      if (connection) {
        if (id && !baseVersion) throw new Error('일정 버전을 확인할 수 없습니다. 다시 열어 주세요.')
        await editEvent({ type: 'event', id: id ?? crypto.randomUUID(), draft: event, baseVersion })
      } else {
        if (event.calendarId) throw new Error('공유 캘린더를 사용하려면 로그인해 주세요.')
        const calendar = useCalendarStore.getState()
        if (id) calendar.updateEvent(id, event)
        else calendar.addEvent(event)
      }
    },
    removeEvent: async (id, baseVersion) => {
      if (!connection) return useCalendarStore.getState().deleteEvent(id)
      if (!baseVersion) throw new Error('일정 버전을 확인할 수 없습니다. 다시 열어 주세요.')
      await editEvent({ type: 'deleteEvent', id, baseVersion })
    },
    getRevisions: async (id) => {
      if (!connection) throw new Error('이력을 확인하려면 로그인해 주세요.')
      return connection.client.getRevisions(id)
    },
    createCalendar: (name) => change((client) => client.create(name)),
    renameCalendar: (id, name) => change((client) => client.rename(id, name)),
    removeCalendar: (id) => change((client) => client.remove(id)),
    invite: (id, email, role) => change((client) => client.invite(id, email, role)),
    respond: (id, accept) => change((client) => client.respond(id, accept)),
    changeRole: (id, memberId, role) => change((client) => client.changeRole(id, memberId, role)),
    removeMember: (id, memberId) => change((client) => client.removeMember(id, memberId)),
  }
})

setTodoCalendarResolver(() => useAgendaStore.getState().calendars)
