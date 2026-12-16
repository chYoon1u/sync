import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TimerNotifier } from '@/services/TimerNotifier'

const created = vi.fn()
const completion = (runId = 'run-1', completedSteps = 1) => ({
  workspaceKey: 'timer-store', runId, completedSteps,
  signal: new AbortController().signal, message: '집중 완료',
})
const receiptKey = 'timer-store:notifications'

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('Notification', class {
    static permission = 'granted'
    constructor(_title: string, options: NotificationOptions) {
      created(options)
    }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  localStorage.clear()
})

describe('TimerNotifier', () => {
  it('같은 실행에서 이미 보낸 단계와 늦게 복귀한 이전 단계는 건너뛴다', async () => {
    await TimerNotifier.notify(completion('run', 3))
    await TimerNotifier.notify(completion('run', 3))
    await TimerNotifier.notify(completion('run', 1))
    await TimerNotifier.notify(completion('run', 4))
    await TimerNotifier.notify(completion('next-run'))
    expect(created).toHaveBeenCalledTimes(3)
    expect(new Set(created.mock.calls.map(([options]) => options.tag)).size).toBe(3)
    expect(JSON.parse(localStorage.getItem(receiptKey)!)).toEqual([['run', 4], ['next-run', 1]])
  })

  it('발송 기록을 작업 공간별로 분리한다', async () => {
    const event = completion()
    await TimerNotifier.notify(event)
    await TimerNotifier.notify({ ...event, workspaceKey: 'sync:user-a:timer-store' })
    await TimerNotifier.notify(event)
    expect(created).toHaveBeenCalledTimes(2)
    expect(localStorage.getItem('sync:user-a:timer-store:notifications')).toBeTruthy()
  })

  it('잠금을 기다리는 동안 계정이 바뀌면 이전 알림을 보내지 않는다', async () => {
    const workspace = new AbortController()
    const request = vi.fn(async (_key: string, _options: LockOptions, send: () => void) => {
      await Promise.resolve()
      send()
    })
    vi.stubGlobal('navigator', { locks: { request } })
    const pending = TimerNotifier.notify({ ...completion(), signal: workspace.signal })
    workspace.abort()
    await pending
    expect(request).toHaveBeenCalledWith(receiptKey, { signal: workspace.signal }, expect.any(Function))
    expect(created).not.toHaveBeenCalled()
    expect(localStorage.getItem(receiptKey)).toBeNull()
  })

  it('생성 실패를 발송으로 기록하지 않아 다음 창에서 다시 시도할 수 있다', async () => {
    created.mockImplementationOnce(() => { throw new Error('notification unavailable') })
    await TimerNotifier.notify(completion())
    expect(localStorage.getItem(receiptKey)).toBeNull()
    await TimerNotifier.notify(completion())
    await TimerNotifier.notify(completion())
    expect(created).toHaveBeenCalledTimes(2)
    expect(localStorage.getItem(receiptKey)).toBeTruthy()
  })

  it('손상된 기록을 복구하고 최근 실행별 마지막 한 단계만 보관한다', async () => {
    localStorage.setItem(receiptKey, 'bad json')
    for (let i = 0; i < 70; i++) await TimerNotifier.notify(completion('timer-' + i))
    await TimerNotifier.notify(completion('timer-69', 2))
    const receipts = JSON.parse(localStorage.getItem(receiptKey)!)
    expect(receipts).toHaveLength(64)
    expect(receipts[0]).toEqual(['timer-6', 1])
    expect(receipts.at(-1)).toEqual(['timer-69', 2])
    expect(created).toHaveBeenCalledTimes(71)
  })
})
