import type { Todo } from '@/types/todo'
import { addDays, localDateKey } from '@/utils/todo'

export interface RolloverSettings {
  cutoffTime: string
  enabledOn: string | null
  lastRun?: { date: string; count: number }
  // 마지막 마감 뒤 그날 날짜로 새로 등록한 개인 할 일만 다음 날 다시 확인한다.
  lateIds?: string[]
  manual?: { date: string; ids: string[] }
}

export function isDayClosed(settings: RolloverSettings, today: string) {
  return !!settings.enabledOn && settings.enabledOn <= today && settings.lastRun?.date === today
}

export function validCutoff(time: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time)
}

// 한 번의 평가에서 모든 항목에 같은 현지 시각과 날짜 범위를 적용한다.
export class RolloverPolicy {
  readonly throughDate: string
  readonly targetDate: string
  readonly due: boolean
  private readonly late: ReadonlySet<string>
  private readonly settings: RolloverSettings

  constructor(settings: RolloverSettings, now: Date) {
    this.settings = settings
    const { enabledOn, cutoffTime, lastRun } = settings
    const today = localDateKey(now)
    const [hour, minute] = cutoffTime.split(':').map(Number)
    // 자정은 전날의 마감이다. 절전 등으로 놓친 마감은 가장 최근 날짜까지 한 번에 처리한다.
    const reached = cutoffTime !== '00:00' && now.getHours() * 60 + now.getMinutes() >= hour * 60 + minute
    this.throughDate = reached ? today : addDays(today, -1)
    this.targetDate = addDays(this.throughDate, 1)
    // 마감 직후에는 오늘 날짜를 유지한다. 자정이나 그 이후 첫 복귀 때만 보충한다.
    this.late = new Set(lastRun && lastRun.date < today ? settings.lateIds : undefined)
    const newCutoff = !lastRun || lastRun.date < this.throughDate
    const catchUp = lastRun?.date === this.throughDate && this.late.size > 0
    this.due = validCutoff(cutoffTime) && !!enabledOn && enabledOn <= this.throughDate &&
      (newCutoff || catchUp)
  }

  eligible(todo: Todo) {
    const { enabledOn, lastRun, manual } = this.settings
    if (!this.due || !enabledOn || todo.completed || todo.calendarId || !todo.dueDate) return false
    if (todo.dueDate < enabledOn || todo.dueDate > this.throughDate) return false
    if (lastRun && todo.dueDate < lastRun.date) return false
    if (todo.dueDate === lastRun?.date && !this.late.has(todo.id)) return false
    return !(manual && manual.date >= this.throughDate && manual.ids.includes(todo.id))
  }

  // 같은 루틴이나 기간의 다음 발생분이 이미 있으면 두 항목의 구분과 완료 기록을 보존한다.
  select(todos: Todo[], blocked: ReadonlySet<string>) {
    const occupied = new Set<string>()
    const reserve = (todo: Todo) => {
      if (todo.routineId) occupied.add('routine:' + todo.routineId)
      if (todo.seriesId) occupied.add('series:' + todo.seriesId)
    }
    for (const todo of todos) {
      if (todo.dueDate === this.targetDate && !todo.calendarId) reserve(todo)
    }
    const ids = new Set<string>()
    for (const todo of todos) {
      if (!this.eligible(todo) || blocked.has(todo.id)) continue
      if (todo.routineId && occupied.has('routine:' + todo.routineId)) continue
      if (todo.seriesId && occupied.has('series:' + todo.seriesId)) continue
      reserve(todo)
      ids.add(todo.id)
    }
    return ids
  }
}
