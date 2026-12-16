// Executed inside an isolated Sync test page. Observation only, no permission or clock overrides.
export function observeNotifications() {
  const native = window.Notification
  if (!native) return 'unsupported'
  // Pass every operation straight to Chrome. Only observe events on the actual returned object.
  const log = []
  window.syncObservation = log
  window.syncFocusCount = 0
  window.addEventListener('focus', () => window.syncFocusCount++)
  window.Notification = new Proxy(native, {
    get(target, key) {
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' && key === 'requestPermission' ? value.bind(target) : value
    },
    construct(target, args) {
      const notification = Reflect.construct(target, args)
      const matches = notification.title === 'Sync 타이머' && notification.body === '1분 타이머 완료'
      log.push({ type: 'created', matches, at: Date.now() })
      for (const type of ['show', 'error', 'close']) {
        notification.addEventListener(type, e => log.push({ type, matches, trusted: e.isTrusted, at: Date.now() }))
      }
      return notification
    },
  })
  return native.permission
}
