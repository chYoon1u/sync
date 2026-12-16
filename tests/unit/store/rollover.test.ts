import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTodoStore } from '@/store/useTodoStore'
import { switchWorkspace } from '@/store/workspace'
import type { Todo } from '@/types/todo'

const store = useTodoStore.getState
const day = '2026-12-16'
const tomorrow = '2026-12-17'
const cutoff = new Date(day + 'T23:00:00')

function task(id: string, props: Partial<Todo> = {}): Todo {
  return { id, title: id, completed: false, priority: 'medium', dueDate: day,
    createdAt: new Date().toISOString(), ...props }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(day + 'T21:00:00'))
  localStorage.clear()
  useTodoStore.setState(useTodoStore.getInitialState(), true)
})

afterEach(() => {
  switchWorkspace(null)
  vi.useRealTimers()
})

describe('RolloverPolicy와 개인 할 일', () => {
  it('기본값과 유효하지 않은 시각은 이월하지 않고, 기준 시각부터 한 번만 처리한다', () => {
    const pending = task('미완료', { dueTime: '21:30', memo: '남은 자료', version: 5 })
    const excluded = [
      task('완료', { completed: true }), task('날짜 없음', { dueDate: undefined }),
      task('이전 날짜', { dueDate: '2026-12-15' }), task('다음 날짜', { dueDate: tomorrow }),
      task('공유', { calendarId: 'group' }), task('충돌'),
    ]
    useTodoStore.setState({ todos: [pending, ...excluded] })
    store().saveRolloverSettings(true, '24:00')
    store().rollOverDueTodos(cutoff)
    expect(store().rollover.enabledOn).toBeNull()
    expect(store().todos[0]).toEqual(pending)
    store().saveRolloverSettings(true, '23:00')
    store().rollOverDueTodos(new Date(cutoff.getTime() - 1))
    expect(store().todos[0]).toEqual(pending)
    expect(store().rollover.lastRun).toBeUndefined()

    store().rollOverDueTodos(cutoff, new Set(['충돌']))
    expect(store().rollover.lastRun).toEqual({ date: day, count: 1 })
    expect(store().todos).toEqual([{ ...pending, dueDate: tomorrow }, ...excluded])
    const after = store()
    store().rollOverDueTodos(new Date(cutoff.getTime() + 1))
    expect(store()).toBe(after)
  })

  it('직접 넘긴 어제·오늘 항목은 재시작 후 같은 날 다시 옮기지 않는다', async () => {
    useTodoStore.setState({ todos: [task('어제', { dueDate: '2026-12-15' }), task('오늘')] })
    store().moveTodoToNextDay('어제')
    store().moveTodoToNextDay('오늘')
    store().saveRolloverSettings(true, '23:00')
    await useTodoStore.persist.rehydrate()
    store().rollOverDueTodos(cutoff)
    expect(store().todos.map(todo => todo.dueDate)).toEqual([day, tomorrow])
    expect(store().rollover.lastRun?.count).toBe(0)
  })

  it('마감 후 오늘로 등록한 할 일만 자정에 한 번 보충하고 같은 날의 이월 건수를 합친다', async () => {
    useTodoStore.setState({ todos: [task('기존'), task('마감 때 충돌')] })
    store().saveRolloverSettings(true, '23:00')
    store().rollOverDueTodos(cutoff, new Set(['마감 때 충돌']))
    vi.setSystemTime(new Date(day + 'T23:10:00'))
    store().addTodo('늦게 등록', 'high', day, '발표 자료', '23:55')
    const late = store().todos[0]
    store().addTodo('과거 지정', 'medium', '2026-12-15')
    store().addTodo('날짜 없음')
    store().addTodo('직접 넘김', 'medium', day)
    store().moveTodoToNextDay(store().todos[0].id)
    store().addTodo('완료', 'medium', day)
    store().toggleTodo(store().todos[0].id)
    store().addTodo('충돌 중', 'medium', day)
    const blocked = new Set([store().todos[0].id])
    store().addTodo('기간', 'medium', day, undefined, undefined, tomorrow)
    const before = store().todos
    await useTodoStore.persist.rehydrate()
    store().rollOverDueTodos()
    expect(store().todos).toEqual(before)
    vi.setSystemTime(new Date(tomorrow + 'T00:00:00'))
    store().rollOverDueTodos(undefined, blocked)
    expect(store().todos).toEqual(before.map(todo =>
      todo.id === late.id ? { ...late, dueDate: tomorrow } : todo))
    expect(store().rollover.lastRun).toEqual({ date: day, count: 2 })
    expect(store().rollover.lateIds).toBeUndefined()
    const after = store()
    store().rollOverDueTodos()
    expect(store()).toBe(after)
  })

  it('자정을 놓치고 다음 마감에 복귀해도 늦은 항목은 한 번만 옮기며 과거 날짜 지정은 보존한다', async () => {
    store().saveRolloverSettings(true, '23:00')
    store().rollOverDueTodos(cutoff)
    vi.setSystemTime(new Date(day + 'T23:10:00'))
    store().addTodo('늦은 등록', 'medium', day)
    await useTodoStore.persist.rehydrate()
    vi.setSystemTime(new Date(tomorrow + 'T23:00:00'))
    store().addTodo('직접 지정한 어제', 'medium', day)
    store().rollOverDueTodos()
    expect(store().todos.map(todo => todo.dueDate)).toEqual([day, '2026-12-18'])
    expect(store().rollover.lastRun).toEqual({ date: tomorrow, count: 1 })
  })

  it('마감 후 추가한 루틴은 중복 생성하지 않고, 자동 이월을 끄면 보충도 취소한다', () => {
    store().saveRolloverSettings(true, '23:00')
    store().rollOverDueTodos(cutoff)
    vi.setSystemTime(new Date(day + 'T23:10:00'))
    store().addRoutine({ title: '예약', weekdays: [], scheduledDate: day, priority: 'medium' })
    vi.setSystemTime(new Date(tomorrow + 'T00:00:00'))
    store().rollOverDueTodos()
    store().materializeRoutines(day, 2)
    expect(store().todos.map(todo => todo.dueDate)).toEqual([tomorrow])

    vi.setSystemTime(new Date(tomorrow + 'T23:00:00'))
    store().rollOverDueTodos()
    store().addTodo('오늘 유지', 'medium', tomorrow)
    store().saveRolloverSettings(false, '23:00')
    expect(store().rollover.lateIds).toBeUndefined()
    store().rollOverDueTodos(new Date('2026-12-18T00:00:00'))
    expect(store().todos[0].dueDate).toBe(tomorrow)
  })

  it('앱이 닫힌 동안 지난 마감은 재실행 시 한 번에 반영하고 다시 끄면 실행하지 않는다', () => {
    store().addTodo('발표', 'high', day)
    store().saveRolloverSettings(true, '23:00')
    store().rollOverDueTodos(new Date('2026-12-19T09:00:00'))
    expect(store().todos[0].dueDate).toBe('2026-12-19')
    expect(store().rollover.lastRun).toEqual({ date: '2026-12-18', count: 1 })
    store().saveRolloverSettings(false, '23:00')
    store().rollOverDueTodos(new Date('2026-12-19T23:59:59'))
    expect(store().todos[0].dueDate).toBe('2026-12-19')
  })

  it('00:00은 전날의 마감으로 처리하며 연도를 넘겨도 오늘 할 일을 보존한다', () => {
    useTodoStore.setState({ todos: [
      task('지난해', { dueDate: '2026-12-31' }), task('올해', { dueDate: '2027-01-01' }),
    ] })
    store().saveRolloverSettings(true, '00:00')
    store().rollOverDueTodos(new Date('2027-01-01T00:00:00'))
    expect(store().todos.map(todo => todo.dueDate)).toEqual(['2027-01-01', '2027-01-01'])
    expect(store().rollover.lastRun).toEqual({ date: '2026-12-31', count: 1 })
  })

  it('이동한 루틴을 원래 날짜에 재생성하지 않고 다음 날 발생분과 기간 항목을 중복시키지 않는다', async () => {
    store().addRoutine({ title: '수요일', weekdays: [3], priority: 'medium' })
    store().addRoutine({ title: '이틀', weekdays: [3, 4], priority: 'low' })
    store().addTodo('기간', 'medium', day, undefined, undefined, tomorrow)
    store().saveRolloverSettings(true, '23:00')
    store().rollOverDueTodos(cutoff)
    await useTodoStore.persist.rehydrate()
    store().materializeRoutines(day, 2)
    const dates = (title: string) => store().todos
      .filter(item => item.title === title && item.dueDate! <= tomorrow)
      .map(item => item.dueDate)
    expect(dates('수요일')).toEqual([tomorrow])
    expect(dates('이틀')).toEqual([day, tomorrow])
    expect(dates('기간')).toEqual([day, tomorrow])
    expect(store().routines.find(r => r.title === '수요일')?.weekdays).toEqual([3])
  })

  it('게스트와 각 로그인 계정에 설정과 처리 기록을 따로 보관한다', () => {
    store().saveRolloverSettings(true, '19:30')
    switchWorkspace('a')
    expect(store().rollover.enabledOn).toBeNull()
    store().saveRolloverSettings(true, '22:30')
    store().rollOverDueTodos(cutoff)
    switchWorkspace('b')
    expect(store().rollover.enabledOn).toBeNull()
    switchWorkspace('a')
    expect(store().rollover).toMatchObject({ cutoffTime: '22:30', lastRun: { date: day } })
    switchWorkspace(null)
    expect(store().rollover).toEqual({ cutoffTime: '19:30', enabledOn: day })
  })
})
