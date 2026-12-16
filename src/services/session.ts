export interface SessionUser {
  id: string
  displayName: string
  email: string
  profileImageUrl: string | null
}

export interface LoginOptions {
  googleEnabled: boolean
  localEnabled: boolean
}

export async function request(path: string, options: RequestInit = {}) {
  const timeout = AbortSignal.timeout(5000)
  return fetch(path, {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    ...options,
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  })
}

async function readUser(response: Response): Promise<SessionUser> {
  if (!response.ok) throw new Error('세션 조회 실패')
  const { id, displayName, email, profileImageUrl } = await response.json()
  if (!id || typeof id !== 'string' || typeof displayName !== 'string' || typeof email !== 'string') {
    throw new Error('계정 정보 오류')
  }
  return { id, displayName, email, profileImageUrl: profileImageUrl ?? null }
}

export async function getSession(signal: AbortSignal) {
  const response = await request('/api/me', { signal })
  if (response.status === 401) return null
  return readUser(response)
}

async function getConfig(signal?: AbortSignal) {
  const response = await request('/api/auth/config', { signal })
  if (!response.ok) throw new Error('로그인 설정 조회 실패')
  return response.json()
}

export async function getLoginOptions(signal: AbortSignal): Promise<LoginOptions> {
  const { googleEnabled, localEnabled } = await getConfig(signal)
  return { googleEnabled: googleEnabled === true, localEnabled: localEnabled === true }
}

// 세션이 변경되면 CSRF 토큰도 바뀐다. 요청 시점에만 읽고 스토어에 저장하지 않는다.
export async function csrfHeaders(signal?: AbortSignal): Promise<Record<string, string>> {
  const { csrfHeader, csrfToken } = await getConfig(signal)
  if (!csrfHeader || !csrfToken) throw new Error('요청 확인 실패')
  return { [csrfHeader]: csrfToken }
}

async function post(path: string) {
  return request(path, { method: 'POST', headers: await csrfHeaders() })
}

export async function loginLocal(account: 'a' | 'b') {
  return readUser(await post(`/api/auth/local/${account}`))
}

export async function logout() {
  const response = await post('/logout')
  if (response.status !== 204) throw new Error('로그아웃 실패')
  return null
}
