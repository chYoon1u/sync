import { useAgendaStore } from '@/store/useAgendaStore'
import { useSessionStore } from '@/store/useSessionStore'
import { formatYearMonth } from '@/utils/date'

interface Props {
  year: number
  month: number
  onPrev: () => void
  onNext: () => void
  onToday: () => void
  onShare: () => void
  onCollapse: () => void
}

export function CalendarHeader({ year, month, onPrev, onNext, onToday, onShare, onCollapse }: Props) {
  const user = useSessionStore((state) => state.user)
  const refresh = useAgendaStore((state) => state.refresh)
  const busy = useAgendaStore((state) => state.busy)
  const saving = useAgendaStore((state) => state.saving)
  const syncStatus = useAgendaStore((state) => state.offline ? 'offline' : state.syncStatus)
  const invitations = useAgendaStore((state) => state.invitations.length)

  return (
    <div className="grid grid-cols-[1fr_auto_1fr] items-center">
      <div className="flex items-center gap-1">
        <button onClick={onPrev} className="rounded-lg p-2 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-200" aria-label="이전 달">
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="m15 19-7-7 7-7" />
          </svg>
        </button>
        <button onClick={onNext} className="rounded-lg p-2 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-200" aria-label="다음 달">
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="m9 5 7 7-7 7" />
          </svg>
        </button>
        <button onClick={onToday} className="accent-hover rounded-lg border border-zinc-200 px-2 py-1 text-[11px] font-semibold dark:border-zinc-700">
          오늘
        </button>
      </div>

      <h2 className="compact-section-title m-0 text-center font-semibold text-zinc-800 dark:text-zinc-100">
        {formatYearMonth(year, month)}
      </h2>

      <div className="flex items-center justify-end gap-1">
        {user && (
          <>
            <span data-testid="agenda-sync" role="status"
              className="mr-1 inline-flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400"
              title={syncStatus === 'live' ? '변경 시 자동으로 새로고침합니다.' : '연결이 복구되면 최신 자료를 다시 불러옵니다.'}>
              <span className={`size-1.5 rounded-full ${syncStatus === 'live' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              {syncStatus === 'offline' ? '오프라인' : syncStatus === 'live' ? '실시간' : syncStatus === 'connecting' ? '연결 중' : '재연결 중'}
            </span>
            <button
              onClick={() => void refresh()}
              className="accent-hover rounded-lg p-2 text-zinc-500 disabled:opacity-50 dark:text-zinc-400"
              aria-label="새로고침"
              title="할 일과 일정 새로고침"
              disabled={busy || saving}
            >
              <svg className={`size-4 ${busy ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M20 5v5h-5m-11 9v-5h5m11-4a8.2 8.2 0 00-15-2m-1 6a8.2 8.2 0 0015 2" />
              </svg>
            </button>
            <button
              onClick={onShare}
              disabled={syncStatus === 'offline'}
              className="accent-soft accent-text flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold"
              aria-label="공유 캘린더"
              title={invitations > 0 ? `받은 초대 ${invitations}건` : '공유 캘린더 관리'}
              aria-haspopup="dialog"
            >
              <svg className="size-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.7} aria-hidden="true">
                <circle cx="9" cy="8" r="3.5" />
                <path strokeLinecap="round" d="M2.5 20v-1a6.5 6.5 0 0113 0v1m0-15a3.5 3.5 0 010 6.5m2 2a6 6 0 014 5.5v1" />
              </svg>
              공유 캘린더
              {invitations > 0 && (
                <span className="accent-bg flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] text-white">
                  {invitations}
                </span>
              )}
            </button>
          </>
        )}
        <button onClick={onCollapse} className="accent-hover rounded-lg p-2 text-zinc-400 transition" aria-label="캘린더 접기" title="캘린더 접기">
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="m15 5-7 7 7 7" />
          </svg>
        </button>
      </div>
    </div>
  )
}
