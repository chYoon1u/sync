import { beforeEach, describe, expect, it } from 'vitest'
import { useCalendarStore } from '@/store/useCalendarStore'
import { usePlayerStore } from '@/store/usePlayerStore'
import { useTimeTrackerStore } from '@/store/useTimeTrackerStore'
import { useTimerStore } from '@/store/useTimerStore'
import { useTodoStore } from '@/store/useTodoStore'
import { getWorkspaceSignal, switchWorkspace } from '@/store/workspace'
import { createTestPlayer } from '../../fixtures/mediaPlayer'

beforeEach(() => {
  localStorage.clear()
  switchWorkspace('reset')
  switchWorkspace(null)
})

function populate(title: string) {
  const date = '2026-12-15'
  useTodoStore.getState().addTodo(title)
  useCalendarStore.getState().addEvent({ title, date })
  useTimeTrackerStore.getState().addGoal(date, title)
  useTimerStore.getState().start(60, title)
  usePlayerStore.getState().addTrack({
    title, youtubeId: title, youtubeUrl: '', thumbnail: '', artist: '', durationMs: 1000,
  })
}

function expectWorkspace(title?: string, localAgenda = false) {
  const expected = title ? [title] : []
  expect(useTodoStore.getState().todos.map((todo) => todo.title)).toEqual(localAgenda ? expected : [])
  expect(useCalendarStore.getState().events.map((event) => event.title)).toEqual(localAgenda ? expected : [])
  expect(useTimeTrackerStore.getState().goals.map((goal) => goal.title)).toEqual(expected)
  expect(useTimerStore.getState().label).toBe(title ?? '타이머')
  expect(usePlayerStore.getState().playlist.map((track) => track.title)).toEqual(expected)
}

describe('계정별 로컬 작업 공간', () => {
  it('게스트 자료를 자동 이전하지 않고 계정 전환과 로그아웃 후 각각의 저장본을 복원한다', () => {
    populate('게스트')
    const guestData = localStorage.getItem('todo-store')
    localStorage.setItem('sync:a:todo-store', guestData!)
    const previousEvents = localStorage.getItem('calendar-store')
    localStorage.setItem('sync:a:calendar-store', previousEvents!)
    switchWorkspace('a')
    expectWorkspace()
    populate('A')
    expect(localStorage.getItem('todo-store')).toBe(guestData)
    expect(localStorage.getItem('sync:a:todo-store')).toBe(guestData)
    expect(localStorage.getItem('sync:a:calendar-store')).toBe(previousEvents)
    expect(JSON.parse(localStorage.getItem('sync:a:prefs:todo-store')!).state.todos).toEqual([])
    expect(JSON.parse(localStorage.getItem('sync:a:prefs:calendar-store')!).state.events).toEqual([])

    switchWorkspace('b')
    expectWorkspace()
    populate('B')
    switchWorkspace('a')
    expectWorkspace('A')
    switchWorkspace(null)
    expectWorkspace('게스트', true)
    expect(localStorage.getItem('todo-store')).toBe(guestData)
    switchWorkspace('b')
    expectWorkspace('B')
  })

  it('동일 세션은 유지하고 다른 계정으로 바뀔 때만 재생과 비동기 작업을 정리한다', () => {
    switchWorkspace('a')
    const signal = getWorkspaceSignal()
    const player = createTestPlayer()
    usePlayerStore.setState({
      _player: player,
      isPlayerOpen: true,
      pendingPlayIndex: 0,
    })
    useTodoStore.getState().setFilter('allDates')
    switchWorkspace('a')
    expect(player.stop).not.toHaveBeenCalled()
    expect(signal.aborted).toBe(false)
    expect(useTodoStore.getState().filter).toBe('allDates')

    switchWorkspace('b')
    expect(player.stop).toHaveBeenCalledTimes(1)
    expect(signal.aborted).toBe(true)
    expect(getWorkspaceSignal().aborted).toBe(false)
    expect(usePlayerStore.getState()).toMatchObject({
      _player: null, isPlayerOpen: false, pendingPlayIndex: null,
    })
    expect(useTodoStore.getState().filter).toBe('today')
  })

  it('계정의 저장본이 손상된 경우 직전 계정 자료를 보여주거나 손상된 원문을 덮어쓰지 않는다', () => {
    localStorage.setItem('sync:b:prefs:todo-store', '{')
    switchWorkspace('a')
    populate('A')
    switchWorkspace('b')
    expectWorkspace()
    expect(localStorage.getItem('sync:b:prefs:todo-store')).toBe('{')
    switchWorkspace('a')
    expectWorkspace('A')
  })
})
