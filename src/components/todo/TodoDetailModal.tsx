import { useEffect, useState } from 'react'
import { useAgendaStore } from '@/store/useAgendaStore'
import { canEditTodo, useTodoStore } from '@/store/useTodoStore'
import type { Todo, Priority } from '@/types/todo'
import { TodoCalendarSelect } from './TodoCalendar'

interface Props {
  todo: Todo
  onClose: () => void
}

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'high', label: '높음' },
  { value: 'medium', label: '중간' },
  { value: 'low', label: '낮음' },
]

export function TodoDetailModal({ todo, onClose }: Props) {
  const updateTodo = useTodoStore((state) => state.updateTodo)
  const calendars = useAgendaStore((state) => state.calendars)
  const current = useTodoStore((state) => state.todos.find((item) => item.id === todo.id))
  const [base, setBase] = useState(todo)
  const [calendarId, setCalendarId] = useState(todo.calendarId ?? '')
  const [title, setTitle] = useState(todo.title)
  const [memo, setMemo] = useState(todo.memo ?? '')
  const [priority, setPriority] = useState(todo.priority)
  const [dueDate, setDueDate] = useState(todo.dueDate ?? '')
  const [dueTime, setDueTime] = useState(todo.dueTime ?? '')
  const [endDate, setEndDate] = useState('')
  const accessible = current && (!current.calendarId || calendars.some((item) => item.id === current.calendarId))
  const stale = current && (base.version !== current.version ||
    base.calendarId !== current.calendarId || base.dueDate !== current.dueDate)
  const readOnly = !canEditTodo(current?.calendarId, calendars)
  const writable = canEditTodo(calendarId, calendars)

  const reload = (latest: Todo) => {
    setBase(latest)
    setCalendarId(latest.calendarId ?? '')
    setTitle(latest.title)
    setMemo(latest.memo ?? '')
    setPriority(latest.priority)
    setDueDate(latest.dueDate ?? '')
    setDueTime(latest.dueTime ?? '')
    setEndDate('')
  }

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // 날짜 상세 안에서 열어도 현재 창만 닫는다.
      event.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', closeOnEscape, true)
    return () => document.removeEventListener('keydown', closeOnEscape, true)
  }, [onClose])

  const save = () => {
    const trimmed = title.trim()
    if (!trimmed || !accessible || stale || readOnly || !writable) return
    updateTodo(base.id, {
      title: trimmed,
      calendarId: calendarId || undefined,
      memo: memo.trim() || undefined,
      priority,
      dueDate: dueDate || undefined,
      dueTime: dueTime || undefined,
    }, { baseVersion: base.version, endDate })
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-70 flex items-center justify-center bg-zinc-950/45 p-6 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section role="dialog" aria-modal="true" aria-labelledby="todo-detail-title" className="max-h-full w-[520px] max-w-full overflow-y-auto rounded-3xl border border-white/60 bg-white p-6 text-left shadow-2xl dark:border-zinc-700 dark:bg-zinc-800">
        <div className="mb-5 flex items-center justify-between gap-4">
          <h3 id="todo-detail-title" className="truncate text-lg font-semibold text-zinc-900 dark:text-white">투두 상세</h3>
          {accessible && readOnly && <span className="ml-auto rounded-md bg-sky-50 px-2 py-1 text-xs text-sky-700 dark:bg-sky-950 dark:text-sky-200">보기 전용</span>}
          <button onClick={onClose} aria-label="상세 창 닫기" className="shrink-0 rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-700">
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        {!accessible ? (
          <p role="alert" className="text-sm text-zinc-600 dark:text-zinc-300">할 일이 삭제되었거나 접근 권한이 변경되었습니다.</p>
        ) : (
          <>
            {current && stale && (
              <div role="alert" className="mb-4 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                <p>다른 곳에서 할 일을 변경했습니다. 최신 내용을 불러오면 입력 중인 내용이 사라집니다.</p>
                <button type="button" className="mt-1 font-semibold underline underline-offset-2" onClick={() => reload(current)}>최신 내용 불러오기</button>
              </div>
            )}
            <fieldset className="min-w-0" disabled={readOnly || stale}>
              {(calendars.length > 0 || calendarId) && (
                <div className="mb-4 space-y-1">
                  <TodoCalendarSelect calendars={calendars} value={calendarId} onChange={setCalendarId}
                    locked={!!base.calendarId || !!base.routineId} />
                  {base.routineId && <p className="text-xs text-zinc-500 dark:text-zinc-400">루틴은 개인 할 일로만 관리할 수 있습니다.</p>}
                  {!base.calendarId && calendarId && (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {writable ? '저장하면 메모를 포함해 구성원에게 공개되며 개인 할 일로 되돌릴 수 없습니다.' : '편집할 수 있는 캘린더를 선택하세요.'}
                    </p>
                  )}
                </div>
              )}
              <label className="block text-xs font-semibold text-zinc-500">
                이름
                <input maxLength={500} value={title} onChange={(event) => setTitle(event.target.value)} className="accent-focus mt-1.5 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-800 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100" />
              </label>
              <label className="mt-4 block text-xs font-semibold text-zinc-500">
                메모
                <textarea maxLength={10000} value={memo} onChange={(event) => setMemo(event.target.value)} rows={7} placeholder="세부 내용이나 기억할 내용을 적어두세요" className="accent-focus mt-1.5 w-full resize-none rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm leading-relaxed text-zinc-800 focus:outline-none dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100" />
              </label>

              <div className="mt-4 flex flex-wrap gap-3">
                <div className="min-w-36 flex-1">
                  <p className="mb-1.5 text-xs font-semibold text-zinc-500">우선순위</p>
                  <div className="flex gap-1.5">
                    {PRIORITIES.map((item) => (
                      <button key={item.value} type="button" onClick={() => setPriority(item.value)} className={`flex-1 rounded-lg px-2 py-2 text-xs font-medium ${priority === item.value ? 'accent-bg text-white' : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-300'}`}>
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="min-w-32 flex-1 text-xs font-semibold text-zinc-500">
                  날짜
                  <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} className="mt-1.5 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-2 text-xs text-zinc-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-300" />
                </label>
                <label className="min-w-32 flex-1 text-xs font-semibold text-zinc-500">
                  완료 시간
                  <input type="time" value={dueTime} onChange={(event) => setDueTime(event.target.value)} className="mt-1.5 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-2 text-xs text-zinc-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-300" />
                </label>
              </div>
              <label className="mt-3 block text-xs font-semibold text-zinc-500">
                기간 종료일
                <input
                  type="date"
                  min={dueDate}
                  value={endDate}
                  onChange={(event) => setEndDate(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-2 text-xs text-zinc-600 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-300"
                />
              </label>

            </fieldset>
            <div className="mt-6 flex justify-end gap-2">
              <button onClick={onClose} className="rounded-xl bg-zinc-100 px-4 py-2 text-sm text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-700 dark:text-zinc-300">취소</button>
              <button onClick={save} disabled={!title.trim() || stale || readOnly || !writable} className="accent-bg accent-bg-hover rounded-xl px-5 py-2 text-sm font-semibold text-white disabled:opacity-40">저장</button>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
