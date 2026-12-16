import { useState } from 'react'
import { RolloverPolicy, validCutoff } from '@/services/RolloverPolicy'
import { useTodoStore } from '@/store/useTodoStore'
import { localDateKey } from '@/utils/todo'

export function RolloverSettings() {
  const settings = useTodoStore((state) => state.rollover)
  const save = useTodoStore((state) => state.saveRolloverSettings)
  const [enabled, setEnabled] = useState(!!settings.enabledOn)
  const [time, setTime] = useState(settings.cutoffTime)
  const [saved, setSaved] = useState(false)
  const changed = enabled !== !!settings.enabledOn || time !== settings.cutoffTime
  const now = new Date()
  const willRun = enabled && changed && new RolloverPolicy({
    ...settings, enabledOn: settings.enabledOn ?? localDateKey(now), cutoffTime: time,
  }, now).due

  return (
    <form
      className="mt-4 space-y-3 border-t border-zinc-200 pt-4 text-xs dark:border-zinc-700"
      onSubmit={(event) => {
        event.preventDefault()
        save(enabled, time)
        setSaved(true)
      }}
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-zinc-800 dark:text-zinc-200">할 일 자동 이월</span>
        <button
          type="button"
          role="switch"
          aria-label="할 일 자동 이월"
          aria-checked={enabled}
          onClick={() => { setEnabled(!enabled); setSaved(false) }}
          className={`relative h-5 w-9 rounded-full transition ${enabled ? 'accent-bg' : 'bg-zinc-300 dark:bg-zinc-600'}`}
        >
          <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${enabled ? 'translate-x-4' : ''}`} />
        </button>
      </div>
      <p className="break-keep text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
        미완료 개인 할 일을 매일 다음 날로 옮깁니다. 공유 할 일과 직접 넘긴 항목은 제외합니다.
      </p>
      {enabled && (
        <label className="flex items-center justify-between text-zinc-700 dark:text-zinc-300">
          이월 시각
          <input
            type="time"
            required
            aria-label="자동 이월 시각"
            value={time}
            onChange={(event) => { setTime(event.target.value); setSaved(false) }}
            className="accent-focus rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 tabular-nums dark:border-zinc-700 dark:bg-zinc-800"
          />
        </label>
      )}
      {willRun && (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">설정 시각이 지나 저장하면 바로 이월합니다.</p>
      )}
      {enabled && time === '00:00' && (
        <p className="text-[11px] text-zinc-500">자정에는 전날 미완료 항목을 오늘로 옮깁니다.</p>
      )}
      {(changed || saved) && (
        <button
          type="submit"
          disabled={!changed || !validCutoff(time)}
          className="accent-bg accent-bg-hover w-full rounded-lg py-2 font-semibold text-white disabled:opacity-60"
        >
          {saved && !changed ? '저장됨' : '이월 설정 저장'}
        </button>
      )}
      {settings.lastRun && enabled && (
        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
          {settings.lastRun.date} 기준 · {settings.lastRun.count}건 이월
        </p>
      )}
    </form>
  )
}
