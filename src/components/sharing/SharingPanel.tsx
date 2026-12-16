import { useEffect, useRef, useState } from 'react'
import { useAgendaStore } from '@/store/useAgendaStore'
import type { InviteRole, SharedCalendar } from '@/types/calendar'

const roles = { OWNER: '소유자', EDITOR: '편집 가능', VIEWER: '보기 전용' }
const field = 'accent-focus h-9 min-w-0 rounded-lg border border-zinc-200 bg-white px-2.5 outline-none dark:border-zinc-700 dark:bg-zinc-900'
const primary = 'accent-bg accent-bg-hover shrink-0 rounded-lg px-3 py-2 font-semibold text-white disabled:opacity-45'
const secondary = 'accent-hover rounded-lg px-2 py-1.5 font-medium text-zinc-500 disabled:opacity-45 dark:text-zinc-400'
const muted = 'text-[11px] leading-5 text-zinc-500 dark:text-zinc-400'
type Run = (action: () => Promise<void>) => void

function RoleSelect({ label, value, onChange }: {
  label: string
  value: InviteRole
  onChange: (role: InviteRole) => void
}) {
  return (
    <select aria-label={label} className={field} value={value} onChange={(e) => onChange(e.target.value as InviteRole)}>
      <option value="VIEWER">{roles.VIEWER}</option>
      <option value="EDITOR">{roles.EDITOR}</option>
    </select>
  )
}

function OwnerControls({ calendar, run }: { calendar: SharedCalendar; run: Run }) {
  const { invite, changeRole, removeMember, removeCalendar, renameCalendar } = useAgendaStore()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<InviteRole>('VIEWER')
  const [name, setName] = useState<string | null>(null)
  const { id, members, pending } = calendar

  return (
    <div className="space-y-5">
      {name === null ? (
        <div className="flex items-center justify-between gap-2">
          <h3 className="break-all text-base font-bold">{calendar.name}</h3>
          <button className={secondary + ' shrink-0'} onClick={() => setName(calendar.name)}>이름 변경</button>
        </div>
      ) : (
        <form className="flex gap-1.5" onSubmit={(event) => {
          event.preventDefault()
          run(async () => {
            await renameCalendar(id, name.trim())
            setName(null)
          })
        }}>
          <input aria-label="캘린더 이름 변경" className={field + ' flex-1'} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          <button className={primary} disabled={!name.trim()}>저장</button>
          <button type="button" className={secondary} onClick={() => setName(null)}>취소</button>
        </form>
      )}

      <div>
        <h4 className="font-semibold">멤버 초대</h4>
        <form className="my-2 flex gap-1.5" onSubmit={(event) => {
          event.preventDefault()
          run(async () => {
            await invite(id, email.trim(), role)
            setEmail('')
            setRole('VIEWER')
          })
        }}>
          <input className={field + ' flex-1'} type="email" aria-label="초대할 이메일" placeholder="이메일 주소" required
            value={email} maxLength={320} onChange={(e) => setEmail(e.target.value)} />
          <RoleSelect label="초대 권한" value={role} onChange={setRole} />
          <button className={primary} disabled={!email.trim()}>초대하기</button>
        </form>
        <p className={muted}>Sync에 가입된 이메일을 입력하세요. 초대를 수락하면 이 캘린더의 할 일과 일정이 공유됩니다.</p>
      </div>

      {pending.length > 0 && (
        <section>
          <h4 className="font-semibold">수락 대기 중 · {pending.length}</h4>
          <ul>
            {pending.map((item) => (
              <li key={item.id} className="mt-2 flex justify-between gap-2 text-zinc-500 dark:text-zinc-400">
                <span className="break-all">{item.email}</span>
                <span className="shrink-0">{roles[item.role]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h4 className="font-semibold">멤버 · {members.length}</h4>
        <ul className="mt-1 divide-y divide-zinc-100 dark:divide-zinc-800">
          {members.map((member) => (
            <li key={member.userId} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{member.displayName}</p>
                <p className={muted + ' break-all'}>{member.email}</p>
              </div>
              {member.role === 'OWNER' ? (
                <span className="accent-text px-2 font-semibold">{roles.OWNER}</span>
              ) : (
                <>
                  <RoleSelect label={member.email + ' 권한'} value={member.role}
                    onChange={(next) => run(() => changeRole(id, member.userId, next))} />
                  <button className={secondary} aria-label={member.email + ' 내보내기'} onClick={() => {
                    if (window.confirm(member.email + ' 사용자를 이 캘린더에서 내보낼까요?')) run(() => removeMember(id, member.userId))
                  }}>내보내기</button>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="border-t border-zinc-100 pt-3 text-right dark:border-zinc-800">
        <button className="text-[11px] font-medium text-red-600 hover:underline dark:text-red-400" onClick={() => {
          if (window.confirm('‘' + calendar.name + '’ 캘린더와 모든 공유 할 일과 일정, 멤버 및 초대를 삭제할까요? 되돌릴 수 없습니다.')) {
            run(() => removeCalendar(id))
          }
        }}>캘린더 삭제</button>
      </div>
    </div>
  )
}

export function SharingPanel({ onClose }: { onClose: () => void }) {
  const { calendars, invitations, createCalendar, respond, refresh, busy, saving, loadError } = useAgendaStore()
  const dialog = useRef<HTMLDialogElement>(null)
  const [selection, setSelection] = useState<string>()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const selected = calendars.find((item) => item.id === selection) ?? calendars[0]

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    void refresh()
    return () => element.close()
  }, [refresh])

  const run: Run = async (action) => {
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '다시 시도해 주세요.')
    }
  }

  return (
    <dialog ref={dialog} aria-label="공유 캘린더 관리" onCancel={onClose}
      className="m-auto max-h-[85vh] w-[760px] overflow-y-auto rounded-2xl border border-zinc-200 bg-white text-left text-xs text-zinc-800 shadow-2xl backdrop:bg-zinc-950/35 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-zinc-200 bg-white px-5 py-3 dark:border-zinc-700 dark:bg-zinc-900">
        <h2 className="compact-section-title flex-1">공유 캘린더</h2>
        <button className={secondary} disabled={busy || saving} onClick={() => run(refresh)}>새로고침</button>
        <button className={secondary} aria-label="공유 창 닫기" onClick={onClose}>
          <svg className="size-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path strokeLinecap="round" d="M6 6l12 12M6 18 18 6" /></svg>
        </button>
      </header>
      {(error || loadError) && <p role="alert" className="bg-red-50 px-5 py-3 text-red-700 dark:bg-red-950 dark:text-red-300">{error || loadError}</p>}
      <fieldset className="min-w-0" disabled={busy} aria-busy={busy}>
        {invitations.length > 0 && (
          <section className="border-b border-zinc-200 px-5 py-4 dark:border-zinc-700">
            <h3 className="font-semibold">받은 초대 · {invitations.length}</h3>
            <ul>
              {invitations.map((item) => (
                <li key={item.id} className="mt-2 flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="break-all font-medium">{item.calendarName}</p>
                    <p className={muted}>{item.inviterName}님의 초대 · {roles[item.role]}</p>
                  </div>
                  <button className={secondary} onClick={() => run(() => respond(item.id, false))}>거절</button>
                  <button className={primary} onClick={() => run(async () => {
                    await respond(item.id, true)
                    setSelection(item.calendarId)
                  })}>수락</button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="grid min-h-[300px] grid-cols-[245px_1fr]">
          <aside className="border-r border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-700 dark:bg-zinc-950/40">
            <form className="flex gap-1.5" onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                const created = await createCalendar(name.trim())
                setName('')
                setSelection(created.id)
              })
            }}>
              <input className={field + ' flex-1'} aria-label="새 캘린더 이름" placeholder="새 캘린더 이름" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
              <button className={primary} disabled={!name.trim()}>만들기</button>
            </form>
            <h3 className={muted + ' mb-2 mt-5 font-medium'}>참여 중 · {calendars.length}</h3>
            {calendars.map((item) => (
              <button key={item.id} aria-label={item.name} aria-pressed={selected?.id === item.id} onClick={() => {
                setError('')
                setSelection(item.id)
              }} className={'mb-1 block w-full rounded-lg px-3 py-2 text-left ' + (selected?.id === item.id ? 'accent-soft accent-text' : 'accent-hover')}>
                <span className="block break-all font-semibold">{item.name}</span>
                <span className="mt-1 block text-[11px]">{roles[item.role]}</span>
              </button>
            ))}
          </aside>
          <section className="min-w-0 p-5">
            {selected?.role === 'OWNER' ? (
              <OwnerControls key={selected.id} calendar={selected} run={run} />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                <svg className="accent-text mb-1 size-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="16" rx="3" /><path d="M7 3v4m10-4v4M3 10h18m-12 5h6m-3-3v6" />
                </svg>
                <h3 className="break-all text-sm font-bold">{selected?.name ?? '첫 공유 캘린더를 만들어 보세요'}</h3>
                <p className={muted + ' max-w-[320px] break-keep'}>
                  {!selected ? '왼쪽에 이름을 입력하고 캘린더를 만든 뒤 함께할 사람을 초대하세요. 개인 일정과 할 일은 계속 나만 볼 수 있습니다.'
                    : selected.role === 'EDITOR' ? '편집 가능 · 이 캘린더의 할 일과 일정을 추가·수정·삭제할 수 있습니다.'
                    : '보기 전용 · 할 일 목록과 달력에서 공유된 내용을 확인하세요.'}
                </p>
              </div>
            )}
          </section>
        </div>
      </fieldset>
    </dialog>
  )
}
