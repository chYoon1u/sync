// ID와 마지막 단계 번호만 보관한다. 개인 일정, 타이머 이름, 알림 본문은 저장하지 않는다.
type Receipt = [runId: string, step: number]
type Update = (entries: unknown) => Receipt[] | undefined

// 같은 저장소의 readwrite 트랜잭션은 창이 달라도 직전 커밋을 읽는다.
// 잠금을 먼저 얻은 창의 localStorage 변경이 다른 창에 보일 때까지 기다릴 필요가 없다.
function updateDatabase(key: string, update: Update): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('sync-timer-notifications', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('receipts')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('receipts', 'readwrite')
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
        const store = tx.objectStore('receipts')
        const read = store.get(key)
        read.onsuccess = () => {
          try {
            const next = update(read.result)
            if (next) store.put(next, key)
          } catch {
            tx.abort()
          }
        }
      } catch (error) {
        reject(error)
      } finally {
        // 진행 중인 트랜잭션이 끝나면 연결을 닫는다.
        db.close()
      }
    }
  })
}

export async function deliverOnce(key: string, runId: string, step: number, deliver: () => boolean) {
  let checked = false
  const update: Update = (entries) => {
    checked = true
    const receipts: Receipt[] = Array.isArray(entries) ? entries.filter(entry =>
      Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string'
      && Number.isSafeInteger(entry[1]) && entry[1] > 0
    ) : []
    if (receipts.some(([id, last]) => id === runId && last >= step)) return
    if (!deliver()) return
    const next = receipts.filter(([id]) => id !== runId)
    next.push([runId, step])
    // 장시간 반복해도 실행당 한 줄만 남기고 최근 64회 실행으로 제한한다.
    return next.slice(-64)
  }

  try {
    if (window.indexedDB) return await updateDatabase(key, update)
  } catch {
    // 생성 실패나 커밋 실패 뒤 다른 경로로 같은 알림을 다시 보내지 않는다.
    if (checked) return
  }

  // IndexedDB를 열 수 없는 환경에서만 사용한다.
  let saved: unknown
  try {
    saved = JSON.parse(localStorage.getItem(key) ?? '[]')
  } catch {
    // 손상된 기록은 비어 있는 것으로 간주한다.
  }
  const next = update(saved)
  if (next) localStorage.setItem(key, JSON.stringify(next))
}
