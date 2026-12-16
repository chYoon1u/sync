import { useState } from 'react'
import { importSources, type ImportSource } from '@/services/agendaImport'
import { useAgendaStore } from '@/store/useAgendaStore'
import type { SessionUser } from '@/services/session'

export function ImportLocal({ user }: { user: SessionUser }) {
  const importLocal = useAgendaStore(state => state.importLocal)
  const [source, setSource] = useState<ImportSource>()
  const [confirmed, setConfirmed] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [options] = useState(() => {
    try { return importSources(user.id) } catch { return null }
  })

  if (!options) return <p role="alert">기기 자료를 읽지 못했습니다.</p>
  if (message) return <p role="status">{message}</p>
  if (!options.length) return null

  async function copy(selected: ImportSource) {
    setBusy(true)
    try {
      await importLocal(selected)
      setMessage('개인 목록에 복사했습니다. 원본은 기기에 남습니다.')
    } catch {
      setMessage('가져오기를 마치지 못했습니다. 기기 저장 공간을 확인하고 메뉴를 다시 열어 주세요.')
    } finally {
      setBusy(false)
    }
  }

  if (!source) return options.map(item => (
    <button key={item.label} type="button" className="accent-soft accent-text rounded-lg px-3 py-2 font-semibold"
      onClick={() => setSource(item)}>{item.label} 가져오기</button>
  ))
  return (
    <div className="space-y-2 border-y border-zinc-200 py-3 dark:border-zinc-700">
      <p>{source.label} 중 할 일 {source.todos.length}개, 일정 {source.events.length}개를 위 계정의 개인 목록에 복사합니다. 원본은 유지됩니다.</p>
      <label className="flex items-start gap-2 font-medium">
        <input type="checkbox" className="mt-1" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        제 자료이며 이 계정에 저장하겠습니다.
      </label>
      <div className="flex justify-end gap-3">
        <button disabled={busy} onClick={() => setSource(undefined)}>취소</button>
        <button disabled={busy || !confirmed} className="accent-bg rounded-lg px-3 py-1.5 font-semibold text-white disabled:opacity-40"
          onClick={() => void copy(source)}>개인 목록에 복사</button>
      </div>
    </div>
  )
}
