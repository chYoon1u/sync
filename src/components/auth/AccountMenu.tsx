import { useCallback, useEffect, useRef, useState } from 'react'
import { getLoginOptions, type LoginOptions } from '@/services/session'
import { useSessionStore } from '@/store/useSessionStore'
import { useAgendaStore } from '@/store/useAgendaStore'
import { ImportLocal } from './ImportLocal'

const actionClass = 'accent-hover rounded-lg border border-zinc-200 px-3 py-2 text-center text-xs font-semibold dark:border-zinc-600'

function SignInOptions() {
  const signInLocal = useSessionStore((state) => state.signInLocal)
  const [options, setOptions] = useState<LoginOptions | null | undefined>()

  useEffect(() => {
    if (options !== undefined) return
    const controller = new AbortController()
    getLoginOptions(controller.signal)
      .then(setOptions)
      .catch(() => {
        if (!controller.signal.aborted) setOptions(null)
      })
    return () => controller.abort()
  }, [options])

  if (options === undefined) return <p role="status">로그인 방법을 확인하고 있습니다…</p>
  if (!options) {
    return (
      <>
        <p>Sync 서버에 연결할 수 없습니다. 게스트로 계속 사용할 수 있습니다.</p>
        <button type="button" className={actionClass} onClick={() => setOptions(undefined)}>
          다시 시도
        </button>
      </>
    )
  }
  return (
    <>
      {options.googleEnabled ? (
        <a href="/oauth2/authorization/google" className={actionClass}>
          Google로 로그인
        </a>
      ) : (
        <p>서버에 Google 로그인이 설정되지 않았습니다.</p>
      )}
      {options.localEnabled && (
        <div className="grid grid-cols-2 gap-2">
          {(['a', 'b'] as const).map((id) => (
            <button key={id} type="button" className={actionClass} onClick={() => void signInLocal(id)}>
              시험 계정 {id.toUpperCase()}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

export function AccountMenu({ collapsed }: { collapsed: boolean }) {
  const { user, error, signOut, clearError } = useSessionStore()
  const saving = useAgendaStore((state) => state.saving)
  const pending = useAgendaStore((state) => state.pending + state.conflicts.length)
  const [loginFailed, setLoginFailed] = useState(
    () => new URLSearchParams(window.location.search).get('login') === 'error'
  )
  const [open, setOpen] = useState(loginFailed || !!error)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => {
    clearError()
    setLoginFailed(false)
    setOpen(false)
  }, [clearError])

  useEffect(() => {
    if (!loginFailed) return
    const url = new URL(window.location.href)
    url.searchParams.delete('login')
    window.history.replaceState(window.history.state, '', url)
  }, [loginFailed])

  useEffect(() => {
    if (!open) return
    const onClick = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node)) close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      close()
      trigger.current?.focus()
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])

  return (
    <div className="relative ml-1" ref={menu}>
      <button
        type="button"
        ref={trigger}
        className="accent-soft accent-text inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold"
        aria-label={user ? '계정 메뉴' : '로그인'}
        aria-expanded={open}
        title={user?.displayName ?? '로그인'}
        onClick={() => open ? close() : setOpen(true)}
      >
        <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="10" cy="6" r="3.5" />
          <path d="M3 18v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1" />
        </svg>
        {!collapsed && <span className="max-w-24 truncate">{user?.displayName ?? '로그인'}</span>}
      </button>

      {open && (
        <section
          aria-label="Sync 계정"
          className="absolute right-0 top-9 flex w-64 flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4 text-left text-xs leading-5 text-zinc-700 shadow-xl dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
        >
          <div>
            <p className="break-words text-sm font-bold">{user?.displayName ?? 'Sync 로그인'}</p>
            {user && <p className="break-all text-zinc-500 dark:text-zinc-400">{user.email}</p>}
          </div>
          {(loginFailed || error) && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              {error ?? 'Google 로그인을 완료하지 못했습니다. 다시 시도해 주세요.'}
            </p>
          )}
          <p className="break-keep text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
            {user ? '공유 캘린더에 등록한 할 일과 일정은 멤버에게 보입니다. 오프라인 자료는 이 브라우저에 계정별로 보관됩니다.'
              : '게스트 자료는 이 기기에만 남습니다. 로그인해도 자동으로 이전되지 않습니다.'}
          </p>
          {user && <ImportLocal user={user} />}
          {user && pending > 0 && <p>변경 {pending}건은 로그아웃 후에도 기기에 남습니다. 같은 계정으로 로그인하면 동기화를 이어갑니다.</p>}
          {user ? (
            <button type="button" disabled={saving} onClick={() => void signOut()} className={actionClass}>
              {saving ? '동기화 중…' : '로그아웃'}
            </button>
          ) : (
            <SignInOptions />
          )}
        </section>
      )}
    </div>
  )
}
