import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/services/agenda'
import { agendaDisk, firstConflict, partition } from '@/services/agendaLocal'
import { watchAgenda } from '@/services/agendaLive'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useCalendarStore } from '@/store/useCalendarStore'
import { useTodoStore } from '@/store/useTodoStore'
import { getWorkspaceSignal, switchWorkspace } from '@/store/workspace'

vi.mock('@/services/agendaLive', () => ({ watchAgenda: vi.fn() }))

const agenda = useAgendaStore.getState
const todo = useTodoStore.getState
const empty = { userId: 'a', todos: [], events: [], calendars: [], invitations: [] }
type Snapshot = Awaited<ReturnType<ReturnType<typeof api.agendaClient>['load']>>

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

async function connect() {
  switchWorkspace('a')
  const client = api.agendaClient('a', getWorkspaceSignal(), vi.fn())
  const load = vi.spyOn(client, 'load').mockResolvedValue(empty)
  const save = vi.spyOn(client, 'saveTodos').mockResolvedValue(undefined)
  vi.spyOn(api, 'agendaClient').mockReturnValue(client)
  agenda().connect('a', vi.fn())
  await vi.waitFor(() => expect(agenda()).toMatchObject({ ready: true, busy: false }))
  return { load, save, client }
}

afterEach(() => {
  switchWorkspace(null)
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('useAgendaStore', () => {
  it('자동 이월을 오프라인 배치 하나로 기록하고 저장 공간 오류로 실패한 경우에만 재시도한다', async () => {
    const { load, save } = await connect()
    const today = '2026-12-16'
    const now = new Date(today + 'T23:00:00')
    const todos = ['first', 'second'].map((id, index) => ({
      id, title: id, completed: false, priority: 'medium' as const,
      dueDate: today, createdAt: now.toISOString(), version: index + 1,
    }))
    load.mockResolvedValue({ ...empty, todos })
    await agenda().refresh()
    todo().saveRolloverSettings(true, '23:00', now)
    useAgendaStore.setState({ offline: true })

    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('용량 초과') })
    todo().rollOverDueTodos(now)
    expect(agenda().storageError).toBeTruthy()
    expect(todo().rollover.lastRun).toBeUndefined()
    expect(todo().todos).toEqual(todos)
    expect(agendaDisk('a').list()).toHaveLength(0)

    todo().rollOverDueTodos(now)
    todo().rollOverDueTodos(now)
    const entries = agendaDisk('a').list()
    expect(entries).toHaveLength(1)
    expect(entries[0].mutation).toMatchObject({
      type: 'todos', batch: { created: [], deleted: [], updated: [
        { id: 'first', baseVersion: 1, dueDate: '2026-12-17' },
        { id: 'second', baseVersion: 2, dueDate: '2026-12-17' },
      ] },
    })
    expect(save).not.toHaveBeenCalled()
    agenda().retrySave()
    await vi.waitFor(() => expect(agenda().pending).toBe(0))
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.any(Object), entries[0].changeId)
  })

  it('조회 중에 여러 알림이 와도 한 번 더 조회하고 최신 버전을 표시한다', async () => {
    const { load } = await connect()
    const [, signal, notify, status] = vi.mocked(watchAgenda).mock.lastCall!
    status('live')
    expect(agenda().syncStatus).toBe('live')
    const read = pending<Snapshot>()
    const event = { id: 'event', title: '회의', date: '2026-12-16', version: 2 }
    load.mockReturnValueOnce(read.promise).mockResolvedValueOnce({ ...empty, events: [event] })
    notify()
    notify()
    notify()
    expect(load).toHaveBeenCalledTimes(2)
    read.resolve(empty)
    await vi.waitFor(() => expect(useCalendarStore.getState().events).toEqual([event]))
    expect(load).toHaveBeenCalledTimes(3)
    switchWorkspace('b')
    expect(signal.aborted).toBe(true)
    expect(agenda().syncStatus).toBe('connecting')
  })

  it('할 일을 저장하는 도중 수신한 변경 알림은 저장이 끝난 후 반영한다', async () => {
    const { load, save } = await connect()
    const [, , notify] = vi.mocked(watchAgenda).mock.lastCall!
    const pendingSave = pending<void>()
    save.mockReturnValueOnce(pendingSave.promise)
    todo().addTodo('발표')
    load.mockResolvedValueOnce({ ...empty, todos: todo().todos })
    notify()
    expect(load).toHaveBeenCalledOnce()
    pendingSave.resolve()
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    expect(todo().todos[0].title).toBe('발표')
  })

  it('조회 중 저장이 끝난 할 일을 늦게 도착한 이전 목록으로 덮어쓰지 않는다', async () => {
    const { load, save } = await connect()
    const old = pending<Snapshot>()
    load.mockReturnValueOnce(old.promise)
    const refresh = agenda().refresh()
    todo().addTodo('새 할 일')
    await vi.waitFor(() => expect(agenda().saving).toBe(false))
    expect(save).toHaveBeenCalledOnce()
    old.resolve(empty)
    await refresh
    expect(todo().todos.map((item) => item.title)).toEqual(['새 할 일'])
  })

  it('등록 중 바뀐 제목과 완료 상태도 원래 편집 순서와 기준 버전을 유지한다', async () => {
    const { save } = await connect()
    const first = pending<void>()
    save.mockReturnValueOnce(first.promise)
    todo().addTodo('초안')
    const { id } = todo().todos[0]
    todo().updateTodo(id, { title: '최종본' })
    todo().toggleTodo(id)
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][0].created).toMatchObject([{ id, title: '초안', completed: false }])
    first.resolve()
    await vi.waitFor(() => expect(agenda().saving).toBe(false))
    expect(save).toHaveBeenCalledTimes(3)
    expect(save.mock.calls[1][0]).toMatchObject({
      created: [], updated: [{ id, title: '최종본', completed: false, baseVersion: 1 }], deleted: [],
    })
    expect(save.mock.calls[2][0]).toMatchObject({
      created: [], updated: [{ id, title: '최종본', completed: true, baseVersion: 2 }], deleted: [],
    })
  })

  it('저장 실패 후 변경 내용을 유지하고 재시도하면 같은 ID로 전송한다', async () => {
    const { save } = await connect()
    save.mockRejectedValueOnce(new Error('저장 실패'))
    todo().addTodo('다시 저장')
    await vi.waitFor(() => expect(agenda().saveError).toBe('저장 실패'))
    expect(todo().todos[0].title).toBe('다시 저장')
    agenda().retrySave()
    await vi.waitFor(() => expect(agenda()).toMatchObject({ saving: false, saveError: null }))
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1][0]).toEqual(save.mock.calls[0][0])
    expect(save.mock.calls[1][1]).toEqual(save.mock.calls[0][1])
  })

  it('응답 유실 후 다른 기기가 편집했다면 재전송 성공이 최신 캐시 버전을 되돌리지 않는다', async () => {
    const { save, load } = await connect()
    save.mockRejectedValueOnce(new api.AgendaError(0, '응답 유실')).mockResolvedValueOnce('replayed')
    todo().addTodo('발표 초안')
    await vi.waitFor(() => expect(agenda().offline).toBe(true))
    const latest = { ...todo().todos[0], title: '다른 기기에서 수정', version: 2 }
    load.mockResolvedValueOnce({ ...empty, todos: [latest] }).mockRejectedValue(new Error('재조회 실패'))
    await agenda().refresh()
    expect(agendaDisk('a').read()?.todos).toEqual([latest])
    expect(todo().todos).toEqual([latest])
    expect(agendaDisk('a').list()).toEqual([])
  })

  it('서로 충돌한 변경은 따로 해결하고 같은 항목에 이어진 삭제와 수정은 자동 전송하지 않는다', () => {
    const disk = agendaDisk('a')
    const draft = { title: '당일 변경', date: '2026-12-16' }
    disk.append({ type: 'event', id: 'x', draft, baseVersion: 1 })
    disk.append({ type: 'event', id: 'y', draft, baseVersion: 2 })
    disk.append({ type: 'deleteEvent', id: 'x', baseVersion: 2 })
    disk.append({ type: 'event', id: 'z', draft })
    const all = disk.list()
    disk.reject(all[0], '충돌')
    disk.reject(all[1], '충돌')
    const { active, conflicts } = partition(disk.list())
    expect(active).toEqual([all[3]])
    expect(firstConflict(conflicts).entries.map(e => e.changeId)).toEqual([all[0].changeId, all[2].changeId])
    expect(agendaDisk('b').list()).toEqual([])
  })

  it('오프라인 일정 생성과 삭제를 순서대로 보내고 삭제한 할 일의 기준 버전도 보존한다', async () => {
    const { client, load, save } = await connect()
    const event = { title: '면담', date: '2026-12-16' }
    const create = vi.spyOn(client, 'saveEvent').mockResolvedValue({ ...event, id: 'event', version: 1 })
    const remove = vi.spyOn(client, 'removeEvent').mockResolvedValue(undefined)
    useAgendaStore.setState({ offline: true })
    await agenda().saveEvent(event)
    const id = useCalendarStore.getState().events[0].id
    await agenda().removeEvent(id, 1)
    todo().addTodo('삭제할 일')
    const task = todo().todos[0]
    todo().deleteTodo(task.id)
    expect(agenda().pending).toBe(4)
    expect(create).not.toHaveBeenCalled()
    expect(useCalendarStore.getState().events).toHaveLength(0)
    load.mockResolvedValue(empty)
    await agenda().refresh()
    expect(create).toHaveBeenCalledWith({ ...event, id }, undefined, undefined, expect.any(String))
    expect(remove).toHaveBeenCalledWith(id, 1, expect.any(String))
    expect(create.mock.invocationCallOrder[0]).toBeLessThan(remove.mock.invocationCallOrder[0])
    expect(save.mock.calls[1][0].deleteVersions).toEqual({ [task.id]: 1 })
    expect(agenda().pending).toBe(0)
  })

  it('오프라인 캐시는 멤버 연락처, 초대 명단과 다른 계정의 자료를 보관하지 않는다', () => {
    const disk = agendaDisk('a')
    disk.save({ ...empty, calendars: [{ id: 'team', name: '팀', role: 'EDITOR',
      members: [{ userId: 'b', displayName: '팀원', email: 'b@test.example', role: 'OWNER' }],
      pending: [{ id: 'invite', email: 'c@test.example', role: 'VIEWER' }] }] })
    expect(disk.read()?.calendars).toEqual([{ id: 'team', name: '팀', role: 'EDITOR', members: [], pending: [] }])
    expect(agendaDisk('b').read()).toBeUndefined()
  })

  it('로그아웃 후 이전 계정의 응답을 무시하고 게스트 저장본을 복원한다', async () => {
    todo().addTodo('게스트')
    const guest = localStorage.getItem('todo-store')
    const { load, save } = await connect()
    const old = pending<Snapshot>()
    load.mockReturnValueOnce(old.promise)
    const refresh = agenda().refresh()
    switchWorkspace(null)
    old.resolve({ ...empty, events: [{ id: '1', date: '2026-12-16', title: 'A의 일정' }] })
    await refresh
    expect(agenda()).toMatchObject({ userId: null, busy: false, ready: false, calendars: [], invitations: [] })
    expect(useCalendarStore.getState().events).toEqual([])
    expect(todo().todos.map((item) => item.title)).toEqual(['게스트'])
    expect(localStorage.getItem('todo-store')).toBe(guest)
    expect(save).not.toHaveBeenCalled()
  })
})
