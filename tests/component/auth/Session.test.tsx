import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountMenu } from '@/components/auth/AccountMenu'
import { SessionBoundary } from '@/components/auth/SessionBoundary'
import { useSessionStore } from '@/store/useSessionStore'
import { switchWorkspace } from '@/store/workspace'

vi.mock('@/store/workspace', () => ({ switchWorkspace: vi.fn() }))

const request = vi.fn<typeof fetch>()
const profile = { id: 'account-a', displayName: '윤주', email: 'user@example.test', profileImageUrl: null }
const options = { csrfHeader: 'X-CSRF-TOKEN', csrfToken: 'token', googleEnabled: true, localEnabled: false }

function renderApp() {
  return render(
    <SessionBoundary>
      <AccountMenu collapsed={false} />
      <input aria-label="메모" />
    </SessionBoundary>
  )
}

beforeEach(() => {
  vi.stubGlobal('fetch', request)
  useSessionStore.setState(useSessionStore.getInitialState(), true)
})

afterEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  window.history.replaceState({}, '', '/')
})

describe('Sync 로그인과 작업 공간 전환', () => {
  it('로그인 실패를 알리고 서버가 활성화한 로그인 방법만 제공한다', async () => {
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/?login=error&tab=todo')
    request.mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json(options))
      .mockResolvedValueOnce(Response.json(options))
    renderApp()
    expect(await screen.findByRole('alert')).toHaveTextContent('Google 로그인을 완료하지 못했습니다')
    expect(window.location.search).toBe('?tab=todo')
    expect(await screen.findByRole('link', { name: 'Google로 로그인' }))
      .toHaveAttribute('href', '/oauth2/authorization/google')
    expect(screen.queryByText('시험 계정 A')).not.toBeInTheDocument()
    expect(switchWorkspace).toHaveBeenCalledWith(null)
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: '로그인' }))
    expect(await screen.findByRole('link')).toHaveTextContent('Google로 로그인')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('시험 로그인과 로그아웃 직전에 CSRF 토큰을 새로 받아 요청한다', async () => {
    const user = userEvent.setup()
    const local = { ...options, googleEnabled: false, localEnabled: true }
    request.mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json(local))
      .mockResolvedValueOnce(Response.json({ ...local, csrfToken: 'login' }))
      .mockResolvedValueOnce(Response.json({ ...profile, accessToken: 'discard' }))
      .mockResolvedValueOnce(Response.json({ ...local, csrfToken: 'logout' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    renderApp()
    await user.click(await screen.findByRole('button', { name: '로그인' }))
    await user.click(await screen.findByRole('button', { name: '시험 계정 A' }))
    await user.click(await screen.findByRole('button', { name: '계정 메뉴' }))
    expect(screen.getByText(profile.email)).toBeInTheDocument()
    expect(useSessionStore.getState().user).toEqual(profile)
    expect(request).toHaveBeenCalledWith('/api/auth/local/a', expect.objectContaining({
      method: 'POST', headers: { 'X-CSRF-TOKEN': 'login' },
    }))
    await user.click(screen.getByRole('button', { name: '로그아웃' }))
    expect(await screen.findByRole('button', { name: '로그인' })).toBeInTheDocument()
    expect(request).toHaveBeenCalledWith('/logout', expect.objectContaining({
      method: 'POST', headers: { 'X-CSRF-TOKEN': 'logout' },
    }))
    expect(vi.mocked(switchWorkspace).mock.calls).toEqual([[null], [profile.id], [null]])
  })

  it('새로고침으로 세션을 복원하고 만료되면 이전 계정의 편집 내용도 지운다', async () => {
    const user = userEvent.setup()
    request.mockResolvedValueOnce(Response.json(profile))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json(options))
    renderApp()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    await user.type(await screen.findByRole('textbox'), '개인 메모')
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(await screen.findByRole('alert')).toHaveTextContent('세션이 만료되었습니다')
    expect(screen.getByRole('textbox')).toHaveValue('')
    expect(switchWorkspace).toHaveBeenLastCalledWith(null)
  })

  it('서버가 없어도 게스트로 이용할 수 있고 로그인 메뉴에서 연결을 재시도한다', async () => {
    const user = userEvent.setup()
    request.mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json(options))
    renderApp()
    await user.type(await screen.findByRole('textbox'), '로컬')
    await user.click(screen.getByRole('button', { name: '로그인' }))
    await user.click(await screen.findByRole('button', { name: '다시 시도' }))
    expect(await screen.findByRole('link')).toHaveTextContent('Google로 로그인')
    expect(screen.getByRole('textbox')).toHaveValue('로컬')
  })

  it('연결이 끊겨도 인증한 탭을 유지하고 다른 탭에서 로그아웃하면 닫는다', async () => {
    request.mockResolvedValueOnce(Response.json(profile)).mockRejectedValue(new Error('offline'))
    renderApp()
    await screen.findByRole('button', { name: '계정 메뉴' })
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(useSessionStore.getState().user).toEqual(profile)
    expect(switchWorkspace).toHaveBeenCalledTimes(1)
    localStorage.removeItem('sync:active-account')
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(switchWorkspace).toHaveBeenLastCalledWith(null)
  })

  it('이전 계정의 늦은 세션 확인 응답을 무시한다', async () => {
    let finish!: (response: Response) => void
    request.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
      .mockResolvedValueOnce(Response.json(profile))
    const initial = useSessionStore.getState().refresh()
    await useSessionStore.getState().refresh()
    finish(new Response(null, { status: 401 }))
    await initial
    expect(useSessionStore.getState().user).toEqual(profile)
    expect(vi.mocked(switchWorkspace).mock.calls).toEqual([[profile.id]])
  })

  it('로그아웃 응답이 실패하면 세션을 다시 확인하고 오류를 표시한다', async () => {
    const user = userEvent.setup()
    request.mockResolvedValueOnce(Response.json(profile))
      .mockResolvedValueOnce(Response.json(options))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(Response.json(profile))
    renderApp()
    await user.click(await screen.findByRole('button', { name: '계정 메뉴' }))
    await user.click(screen.getByRole('button', { name: '로그아웃' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('로그아웃에 실패했습니다')
    expect(useSessionStore.getState().user).toEqual(profile)
    expect(switchWorkspace).toHaveBeenCalledTimes(1)
  })

  it('다른 탭에는 신호만 전송하고 수신 시 서버가 확인한 계정을 사용한다', async () => {
    const postMessage = vi.fn()
    const close = vi.fn()
    let recheck!: () => void
    vi.stubGlobal('BroadcastChannel', class {
      postMessage = postMessage
      close = close
      set onmessage(callback: () => void) { recheck = callback }
    })
    request.mockResolvedValueOnce(Response.json(profile))
      .mockResolvedValueOnce(Response.json({ ...profile, id: 'account-b' }))
      .mockResolvedValueOnce(Response.json(options))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    const app = renderApp()
    await screen.findByRole('button', { name: '계정 메뉴' })
    expect(postMessage.mock.calls).toEqual([['changed']])
    await act(async () => { recheck() })
    expect(switchWorkspace).toHaveBeenLastCalledWith('account-b')
    expect(postMessage).toHaveBeenCalledTimes(1)
    await act(async () => useSessionStore.getState().signOut())
    expect(postMessage.mock.calls).toEqual([['changed'], ['changed']])
    app.unmount()
    expect(close).toHaveBeenCalledOnce()
  })
})
