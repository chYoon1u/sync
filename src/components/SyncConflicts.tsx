import { firstConflict, type Mutation } from '@/services/agendaLocal'
import { todoChanges } from '@/services/agenda'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useCalendarStore } from '@/store/useCalendarStore'
import { useTodoStore } from '@/store/useTodoStore'
import type { CalendarEvent, EventDraft } from '@/types/calendar'
import type { Todo } from '@/types/todo'

type Row = { local?: Todo | EventDraft; remote?: Todo | CalendarEvent; retry?: Mutation }

function compare(mutation: Mutation, todos: Todo[], events: CalendarEvent[]): Row[] {
  if (mutation.type !== 'todos') {
    const remote = events.find(e => e.id === mutation.id)
    const local = mutation.type === 'event' ? mutation.draft : undefined
    const retry = remote?.version && mutation.baseVersion && (!local || local.calendarId === remote.calendarId)
      ? { ...mutation, baseVersion: remote.version } : undefined
    return [{ local, remote, retry }]
  }
  const { created, updated, deleted, order } = mutation.batch
  const rows: Row[] = created.map(local => ({ local }))
  for (const local of updated) {
    const remote = todos.find(t => t.id === local.id)
    const retry: Mutation | undefined = remote?.version && remote.calendarId === local.calendarId && !order
      ? { type: 'todos', batch: todoChanges([remote], [{ ...local, version: remote.version }]) } : undefined
    rows.push({ local, remote, retry })
  }
  for (const id of deleted) {
    const remote = todos.find(t => t.id === id)
    const retry: Mutation | undefined = remote?.version && !order
      ? { type: 'todos', batch: todoChanges([remote], []) } : undefined
    rows.push({ remote, retry })
  }
  return rows
}

function details(item: Todo | EventDraft) {
  return ('completed' in item
    ? [item.title, item.completed ? '완료' : '미완료', item.dueDate, item.dueTime,
      { high: '높음', medium: '보통', low: '낮음' }[item.priority], item.memo]
    : [item.title, item.date, item.startTime, item.endTime, item.description]).filter(Boolean).join(' · ')
}

export function SyncConflicts({ close }: { close: () => void }) {
  const { conflicts, calendars, busy, saving, offline, resolveConflict } = useAgendaStore()
  const todos = useTodoStore(state => state.todos)
  const events = useCalendarStore(state => state.events)
  const { entries, singleTarget } = firstConflict(conflicts)
  const ids = entries.map(entry => entry.changeId)

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/35">
      <section role="dialog" aria-modal="true" aria-label="동기화 충돌" className="w-[580px] rounded-2xl bg-white p-6 text-left text-sm leading-6 text-zinc-800 shadow-xl dark:bg-zinc-900 dark:text-zinc-100">
        <h2 className="text-base font-bold">저장하지 못한 변경 {ids.length}건</h2>
        <p className="mb-3 text-xs leading-5 text-zinc-500 dark:text-zinc-400">현재 목록에는 서버 내용이 표시됩니다. 필요한 입력을 복사하거나 나중에 다시 확인할 수 있습니다.</p>
        <div className="max-h-[55vh] space-y-4 overflow-y-auto">
          {entries.map(({ changeId, mutation, failure }) => {
            const rows = compare(mutation, todos, events)
            return <div key={changeId}>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">{failure ?? '앞선 변경과 함께 보류되었습니다.'}</p>
              {!rows.length && <p>할 일 순서 변경</p>}
              {rows.map(({ local, remote, retry }, index) => {
                const calendarId = local?.calendarId ?? remote?.calendarId
                const calendar = calendars.find(c => c.id === calendarId)
                if (calendarId && !calendar) return <p key={index}>접근할 수 없는 공유 자료입니다.</p>
                return <div key={index} className="mt-2 space-y-1 rounded-xl bg-zinc-100 p-3 text-xs leading-5 wrap-anywhere select-text dark:bg-zinc-800">
                  <p><b className="mr-2">서버</b>{remote ? details(remote) : '삭제되었거나 조회할 수 없습니다.'}</p>
                  <p><b className="mr-2">내 변경</b>{local ? details(local) : '삭제 요청'}</p>
                  {retry && singleTarget && ids.at(-1) === changeId && calendar?.role !== 'VIEWER' &&
                    <button disabled={busy || saving || offline} className="accent-text font-bold underline disabled:opacity-50"
                      onClick={() => { resolveConflict(ids, retry); close() }}>
                      {local ? '이 버전에 내 변경 적용' : '이 버전 삭제'}
                    </button>}
                </div>
              })}
            </div>
          })}
        </div>
        <div className="mt-5 flex justify-end gap-3 text-xs font-semibold">
          <button disabled={busy || saving} onClick={() => {
            if (window.confirm('표시한 변경 ' + ids.length + '건을 기기에서 버리고 서버 내용을 유지할까요?')) {
              resolveConflict(ids)
              close()
            }
          }}>서버 내용 유지</button>
          <button className="accent-bg rounded-lg px-3 py-2 text-white" onClick={close}>나중에 확인</button>
        </div>
      </section>
    </div>
  )
}
