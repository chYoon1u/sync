import { useRef, useState } from 'react'
import { AgendaError } from '@/services/agenda'
import { useAgendaStore } from '@/store/useAgendaStore'
import { useCalendarStore } from '@/store/useCalendarStore'
import { useSessionStore } from '@/store/useSessionStore'
import type { CalendarEvent } from '@/types/calendar'
import { EventConflict, EventHistory } from './EventVersions'

interface Props {
  selectedDate: string
  event?: CalendarEvent
  live?: CalendarEvent
  onClose: () => void
  onReload: (latest: CalendarEvent) => void
  onSaved: (date: string) => void
}

const fieldClass = 'accent-focus mt-1 w-full min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs font-normal text-zinc-800 outline-none disabled:opacity-80 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100'
const buttonClass = 'rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50'

export function EventForm({ event, live, selectedDate, onSaved, onClose, onReload }: Props) {
  const form = useRef<HTMLFormElement>(null)
  const user = useSessionStore((state) => state.user)
  const calendars = useAgendaStore((state) => state.calendars)
  const saveEvent = useAgendaStore((state) => state.saveEvent)
  const removeEvent = useAgendaStore((state) => state.removeEvent)
  const busy = useAgendaStore((state) => state.busy)
  const [calendarId, setCalendarId] = useState(event?.calendarId ?? '')
  const [title, setTitle] = useState(event?.title ?? '')
  const [date, setDate] = useState(event?.date ?? selectedDate)
  const [startTime, setStartTime] = useState(event?.startTime ?? '')
  const [endTime, setEndTime] = useState(event?.endTime ?? '')
  const [description, setDescription] = useState(event?.description ?? '')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [conflict, setConflict] = useState<CalendarEvent>()
  const calendar = calendars.find((item) => item.id === calendarId)
  const invalidDestination = !!calendarId && (!calendar || calendar.role === 'VIEWER')
  const readOnly = !!event?.calendarId && invalidDestination
  const newer = live && (live.version ?? 0) > (event?.version ?? 0) ? live : undefined
  // A viewer follows the live values. Keep an editor's draft separate even if their role changes.
  const displayed = readOnly && live ? live : { title, date, startTime, endTime, description }
  const timeError = endTime && !startTime
    ? '종료 시간을 지정하려면 시작 시간을 입력하세요.'
    : endTime && endTime <= startTime ? '종료 시간은 시작 시간보다 늦어야 합니다.' : ''

  const draft = {
    title: title.trim(),
    calendarId: calendarId || undefined,
    date,
    startTime: startTime || undefined,
    endTime: endTime || undefined,
    description: description.trim() || undefined,
    color: event?.color,
  }
  const disabled = busy || pending || readOnly || (!confirmDelete && (!draft.title || !date || !!timeError || invalidDestination))

  const submit = async (version?: number) => {
    if (disabled) return
    setError('')
    setPending(true)
    try {
      if (confirmDelete && event) {
        await removeEvent(event.id, version)
        if (form.current) onClose()
      } else {
        await saveEvent(draft, event?.id, version)
        // 저장 중 다른 날짜나 일정을 연 경우 그 화면을 그대로 둔다.
        if (form.current) onSaved(date)
      }
    } catch (reason) {
      if (event && reason instanceof AgendaError && reason.status === 409) {
        // 재시도는 사용자가 비교한 버전으로만 한다. 더 최근 변경은 다시 확인받는다.
        const current = reason.current ?? useCalendarStore.getState().events.find((item) => item.id === event.id)
        if (current?.id === event.id && (current.version ?? 0) > (version ?? 0)) {
          setConflict(current)
          return
        }
      }
      setError(reason instanceof Error ? reason.message : '일정을 변경할 수 없습니다.')
    } finally {
      setPending(false)
    }
  }

  return (
    <form ref={form} onSubmit={(e) => {
      e.preventDefault()
      if (!conflict) void submit(event?.version)
    }} className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h4 className="mr-auto text-sm font-semibold text-zinc-800 dark:text-zinc-100">
          {readOnly ? '일정 상세' : event ? '일정 수정' : '새 일정'}
        </h4>
        {readOnly && <span className="rounded-md bg-sky-50 px-2 py-1 text-[11px] text-sky-700 dark:bg-sky-950 dark:text-sky-200">보기 전용</span>}
        {event && user && (
          <button type="button" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}
            className="accent-hover ml-1 flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
            변경 이력
            <svg className={`size-3.5 ${showHistory ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
            </svg>
          </button>
        )}
      </div>
      {event && user && showHistory && <EventHistory key={Math.max(live?.version ?? 0, conflict?.version ?? 0)} id={event.id} />}
      {!readOnly && !conflict && !pending && newer && (
        <div role="status" className="space-y-1 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-950 dark:text-sky-200">
          <p>다른 곳에서 일정을 변경했습니다. 최신 내용을 불러오면 입력 중인 내용이 사라집니다.</p>
          <button type="button" className="py-1 font-semibold underline underline-offset-2" onClick={() => onReload(newer)}>최신 내용 불러오기</button>
        </div>
      )}
      {!conflict && !pending && event && user && !live && (
        <p role="status" className="text-xs text-amber-700 dark:text-amber-300">목록에서 일정이 사라졌습니다. 입력한 내용은 이 창에 남아 있습니다.</p>
      )}
      <fieldset disabled={readOnly || pending || confirmDelete} className="flex min-w-0 flex-col gap-3 text-[11px] font-semibold leading-4 text-zinc-600 dark:text-zinc-300">
        <label>
          일정 제목
          <input className={fieldClass} value={displayed.title} maxLength={500} required autoFocus
            placeholder="일정 제목을 입력하세요" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          캘린더
          <select aria-label="일정 캘린더" value={calendarId} disabled={!!event?.calendarId}
            className={fieldClass} onChange={(e) => setCalendarId(e.target.value)}>
            <option value="">개인</option>
            {calendars.map((item) => (
              <option key={item.id} value={item.id} disabled={item.role === 'VIEWER'}>
                {item.name}{item.role === 'VIEWER' ? ' (보기 전용)' : ''}
              </option>
            ))}
          </select>
          {!readOnly && invalidDestination ? (
            <span className="mt-1 block font-normal text-red-600 dark:text-red-400">다른 캘린더를 선택하세요. 선택한 캘린더에 편집 권한이 없습니다.</span>
          ) : event && !event.calendarId && calendarId && (
            <span className="mt-1 block font-normal text-amber-700 dark:text-amber-400">저장하면 구성원에게 공개되며 개인 일정으로 되돌릴 수 없습니다.</span>
          )}
        </label>
        <label>
          일정 날짜
          <input type="date" required min="0001-01-01" max="9999-12-31" value={displayed.date}
            className={fieldClass} onChange={(e) => setDate(e.target.value)} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label>
            시작 시간
            <input type="time" value={displayed.startTime ?? ''} className={fieldClass} onChange={(e) => setStartTime(e.target.value)} />
          </label>
          <label>
            종료 시간
            <input type="time" value={displayed.endTime ?? ''} className={fieldClass} aria-invalid={!!timeError}
              onChange={(e) => setEndTime(e.target.value)} />
          </label>
        </div>
        {timeError && <p role="alert" className="text-red-600 dark:text-red-400">{timeError}</p>}
        <label>
          일정 설명
          <textarea value={displayed.description ?? ''} maxLength={10000} rows={3} className={fieldClass}
            placeholder="장소나 준비 사항을 입력하세요" onChange={(e) => setDescription(e.target.value)} />
        </label>
      </fieldset>
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {readOnly ? (
        <button type="button" className={`${buttonClass} accent-soft accent-text`} onClick={onClose}>목록으로</button>
      ) : conflict ? (
        <fieldset disabled={pending} className="min-w-0">
          <EventConflict
            current={conflict}
            draft={draft}
            deleting={confirmDelete}
            disabled={disabled}
            onClose={onClose}
            onReload={() => onReload(newer && (newer.version ?? 0) > (conflict.version ?? 0) ? newer : conflict)}
            onRetry={() => void submit(conflict.version)}
            onCancel={() => {
              setConflict(undefined)
              setConfirmDelete(false)
              setError('')
            }}
          />
        </fieldset>
      ) : (
        <>
          {confirmDelete && (
            <p className="text-xs text-red-600 dark:text-red-400">
              {event?.calendarId ? '이 일정을 삭제하면 다른 구성원에게도 사라집니다. 삭제할까요?' : '이 일정을 삭제할까요?'}
            </p>
          )}
          <div className="flex items-center justify-end gap-1">
            {event && !confirmDelete && (
              <button type="button" disabled={busy || pending} className="mr-auto rounded-lg px-1 py-2 text-xs font-semibold text-red-600 disabled:opacity-50 dark:text-red-400"
                onClick={() => setConfirmDelete(true)}>일정 삭제</button>
            )}
            <button type="button" disabled={pending} className={`${buttonClass} accent-hover`}
              onClick={() => confirmDelete ? setConfirmDelete(false) : onClose()}>취소</button>
            <button type="submit" disabled={disabled}
              className={`${buttonClass} text-white ${confirmDelete ? 'bg-red-600 hover:bg-red-700' : 'accent-bg accent-bg-hover'}`}>
              {confirmDelete ? '삭제 확인' : '일정 저장'}
            </button>
          </div>
        </>
      )}
    </form>
  )
}
