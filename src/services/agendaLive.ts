import { Client, ReconnectionTimeMode } from '@stomp/stompjs'

export type SyncStatus = 'connecting' | 'live' | 'retrying'

// The authenticated WebSocket carries no event contents or browser-supplied destinations.
// Every notification and reconnect goes back through the authorized agenda API.
export function watchAgenda(
  account: string,
  signal: AbortSignal,
  invalidate: () => void,
  onStatus: (status: SyncStatus) => void,
  checkSession: () => void,
) {
  const url = new URL('/api/ws', window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const client = new Client({
    brokerURL: url.href,
    connectHeaders: { 'X-Sync-Account': account },
    connectionTimeout: 8000,
    heartbeatIncoming: 10000,
    heartbeatOutgoing: 10000,
    reconnectDelay: 1000,
    maxReconnectDelay: 15000,
    reconnectTimeMode: ReconnectionTimeMode.EXPONENTIAL,
    discardWebsocketOnCommFailure: true,
    onConnect: () => {
      if (signal.aborted) return
      client.subscribe('/user/queue/agenda', (message) => {
        if (!signal.aborted && message.body === 'CHANGED') invalidate()
      })
      onStatus('live')
      invalidate()
    },
    onWebSocketClose: (event) => {
      if (signal.aborted) return
      onStatus('retrying')
      if (event.code === 1008) checkSession()
    },
  })
  signal.addEventListener('abort', () => void client.deactivate({ force: true }), { once: true })
  client.activate()
}
