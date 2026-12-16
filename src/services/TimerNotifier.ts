import { deliverOnce } from './timerNotificationHistory'

interface TimerCompletion {
  workspaceKey: string
  signal: AbortSignal
  runId: string
  completedSteps: number
  message: string
}

export const TimerNotifier = {
  // 브라우저 권한은 직접 시작하거나 예약하는 사용자 동작에서만 요청한다.
  async requestPermission() {
    try {
      if (window.Notification?.permission === 'default') {
        await window.Notification.requestPermission()
      }
    } catch {
      // 권한 요청을 지원하지 않아도 타이머와 앱 내 완료 표시는 유지한다.
    }
  },

  async notify({ workspaceKey, signal, runId, completedSteps, message }: TimerCompletion) {
    const key = workspaceKey + ':notifications'
    const send = () => deliverOnce(key, runId, completedSteps, () => {
      if (signal.aborted || window.Notification?.permission !== 'granted') return false
      new window.Notification('Sync 타이머', {
        body: message, icon: '/Timer.svg', tag: `${key}:${runId}:${completedSteps}`,
      })
      return true
    })

    try {
      if (signal.aborted || window.Notification?.permission !== 'granted') return
      // 확인·발송·기록을 하나의 잠금 안에서 처리한다. 계정 전환 시 대기를 취소한다.
      if (navigator.locks) await navigator.locks.request(key, { signal }, send)
      else await send()
    } catch {
      // 잠금 취소나 알림·저장 실패가 다음 단계와 창별 완료 안내에 영향을 주지 않는다.
    }
  },
}
