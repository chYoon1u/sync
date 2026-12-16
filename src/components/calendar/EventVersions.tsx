import { useEffect, useRef, useState } from 'react'
import { useAgendaStore } from '@/store/useAgendaStore'
import type { CalendarEvent, EventDraft, EventRevision } from '@/types/calendar'

const actions = { CREATE: '생성', UPDATE: '수정', DELETE: '삭제', BASELINE: '최초 기록' }
const timestamp = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium', timeStyle: 'medium',
})

function EventSummary({ item }: { item: Pick<CalendarEvent, 'title' | 'date' | 'startTime' | 'endTime' | 'description'> }) {
  return (
    <div className="space-y-0.5 text-xs leading-5 text-zinc-700 dark:text-zinc-200">
      <p className="max-h-16 overflow-y-auto break-words font-semibold">{item.title}</p>
      <p className="tabular-nums">{item.date} · {item.startTime || '종일'}{item.endTime && ` – ${item.endTime}`}</p>
      <p className="max-h-20 overflow-y-auto whitespace-pre-wrap break-words text-[11px] text-zinc-500 dark:text-zinc-400">
        {item.description || '설명 없음'}
      </p>
    </div>
  )
}

export function EventHistory({ id }: { id: string }) {
  const getRevisions = useAgendaStore((state) => state.getRevisions)
  const [history, setHistory] = useState<EventRevision[]>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    getRevisions(id).then((items) => {
      if (active) setHistory([...items].sort((a, b) => b.version - a.version))
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : '변경 이력을 불러오지 못했습니다.')
    })
    return () => { active = false }
  }, [getRevisions, id, attempt])

  return (
    <section aria-label="일정 변경 이력" className="max-h-72 overflow-y-auto rounded-lg border border-zinc-200 p-3 text-xs dark:border-zinc-700">
      {error ? (
        <div className="space-y-2">
          <p role="alert" className="text-red-600 dark:text-red-400">{error}</p>
          <button type="button" className="accent-text font-semibold" onClick={() => {
            setError('')
            setAttempt(attempt + 1)
          }}>이력 다시 불러오기</button>
        </div>
      ) : !history ? (
        <p role="status">변경 이력을 불러오는 중입니다.</p>
      ) : history.length === 0 ? (
        <p>변경 이력이 없습니다.</p>
      ) : (
        <ol className="divide-y divide-zinc-200 dark:divide-zinc-700">
          {history.map((revision) => (
            <li key={revision.version} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-center gap-2">
                <span className="accent-soft accent-text shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold">
                  v{revision.version} · {actions[revision.action]}
                </span>
                <span className="break-all font-medium">{revision.editorName || '작성자 미상'}</span>
              </div>
              <time dateTime={revision.changedAt} className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                {timestamp.format(new Date(revision.changedAt))}
              </time>
              <EventSummary item={revision} />
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

interface ConflictProps {
  current: CalendarEvent
  draft: EventDraft
  deleting: boolean
  disabled: boolean
  onReload: () => void
  onRetry: () => void
  onCancel: () => void
  onClose: () => void
}

export function EventConflict({ current, draft, deleting, disabled, onReload, onRetry, onCancel, onClose }: ConflictProps) {
  const calendars = useAgendaStore((state) => state.calendars)
  const calendarName = (id?: string) => id ? calendars.find((item) => item.id === id)?.name ?? '공유' : '개인'
  const panel = useRef<HTMLDivElement>(null)
  const moved = !deleting && current.calendarId && current.calendarId !== draft.calendarId

  useEffect(() => {
    panel.current?.focus()
  }, [current])

  return (
    <div ref={panel} role="alert" aria-label="일정 충돌" tabIndex={-1}
      className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs outline-none dark:border-amber-800 dark:bg-amber-950/40">
      <div className="space-y-1 leading-5 text-amber-900 dark:text-amber-200">
        <p className="font-semibold">{current.deletedAt ? '이미 삭제된 일정입니다.' : '편집 중에 일정이 변경되었습니다.'}</p>
        <p>{current.deletedAt
          ? '이 일정은 다시 저장할 수 없습니다. 필요한 내용을 복사한 뒤 목록으로 돌아가세요.'
          : moved ? '공유 캘린더로 옮겨진 일정입니다. 최신 내용을 불러온 뒤 수정하세요.'
          : deleting ? '최신 내용을 확인한 뒤 삭제 여부를 결정하세요.'
          : '내 변경으로 저장하면 최신 내용 전체가 바뀝니다.'}</p>
      </div>
      <div className="space-y-2 rounded-lg bg-white p-2.5 dark:bg-zinc-900">
        <div className="space-y-1">
          <p className="break-words text-[11px] font-semibold text-sky-700 dark:text-sky-300">
            {current.deletedAt ? '삭제된 일정' : '최신 일정'} · v{current.version} · {calendarName(current.calendarId)}
          </p>
          <EventSummary item={current} />
        </div>
        <div className="space-y-1 border-t border-zinc-200 pt-2 dark:border-zinc-700">
          <p className="accent-text break-words text-[11px] font-semibold">
            {deleting ? '내 요청 · 일정 삭제' : `내 변경 · ${calendarName(draft.calendarId)}`}
          </p>
          <EventSummary item={draft} />
        </div>
      </div>
      {current.deletedAt ? (
        <button type="button" className="accent-soft accent-text w-full rounded-lg py-2 font-semibold" onClick={onClose}>목록으로</button>
      ) : (
        <div className="space-y-1.5 text-center font-semibold">
          {!moved && (
            <button type="button" className={`w-full rounded-lg py-2 text-white disabled:opacity-50 ${deleting ? 'bg-red-600 hover:bg-red-700' : 'accent-bg accent-bg-hover'}`}
              disabled={disabled} onClick={onRetry}>
              {deleting ? '최신 일정 삭제' : '내 변경으로 저장'}
            </button>
          )}
          <div className="flex items-center justify-between gap-2">
            <button type="button" className="accent-hover rounded-lg px-2 py-2" onClick={onCancel}>취소</button>
            <button type="button" className="accent-hover rounded-lg px-2 py-2" onClick={onReload}>최신 내용 불러오기</button>
          </div>
        </div>
      )}
    </div>
  )
}
