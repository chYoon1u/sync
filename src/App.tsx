import { useEffect, useRef, useState } from 'react'
import { AccountMenu } from '@/components/auth/AccountMenu'
import { SessionBoundary } from '@/components/auth/SessionBoundary'
import { AgendaBoundary } from '@/components/AgendaBoundary'
import { TodoView } from '@/components/todo/TodoView'
import { RolloverSettings } from '@/components/todo/RolloverSettings'
import { useTodoSchedule } from '@/hooks/useTodoSchedule'
import { CalendarView } from '@/components/calendar/CalendarView'
import { PlayerView } from '@/components/player/PlayerView'
import { PlayerBar } from '@/components/player/PlayerBar'
import { TimeTrackerView } from '@/components/tracker/TimeTrackerView'
import { TimerView } from '@/components/timer/TimerView'
import { TimerRuntime } from '@/components/timer/TimerRuntime'
import { usePlayerStore } from '@/store/usePlayerStore'
import { useTodoStore } from '@/store/useTodoStore'
import { useCalendarStore } from '@/store/useCalendarStore'
import { useUIStore, type AccentColor } from '@/store/useUIStore'

function AppHeader({ collapsed }: { collapsed: boolean }) {
  const [isSettingsOpen, setSettingsOpen] = useState(false)
  const settingsRef = useRef<HTMLDivElement>(null)
  const { isPlayerOpen, isPlayerMinimized, openPlayer } = usePlayerStore()
  const {
    isDarkMode,
    accentColor,
    customAccent,
    activeTab,
    setAccentColor,
    setCustomAccent,
    setActiveTab,
    toggleDarkMode,
  } = useUIStore()

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setSettingsOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const headerTabs = [
    { id: 'schedule', label: 'Schedule', icon: '/Schedule.svg', activeIcon: '/Schedule_Active.svg' },
    { id: 'timer', label: 'Timer', icon: '/Timer.svg', activeIcon: '/Timer_Active.svg' },
    { id: 'todo', label: 'Todo', icon: '/Todo.svg', activeIcon: '/Todo_Active.svg' },
    { id: 'calendar', label: 'Calendar', icon: '/Calendar.svg', activeIcon: '/Calendar_Active.svg' },
  ] as const

  return (
    <header className="relative z-60 flex h-10 shrink-0 items-center justify-between border-b border-zinc-200 bg-white px-3 dark:border-zinc-800 dark:bg-zinc-950">
      <nav className="flex items-center gap-1" aria-label="주요 화면">
        {headerTabs.map((tab) => {
          const isActive = activeTab === tab.id

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-label={tab.label}
              aria-pressed={isActive}
              title={tab.label}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                isActive ? 'accent-soft' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'
              }`}
            >
              <img
                src={isActive ? tab.activeIcon : tab.icon}
                alt=""
                className="h-4 w-4"
                aria-hidden="true"
              />
            </button>
          )
        })}
      </nav>

      {!collapsed && (
        <h1 className="pointer-events-none absolute left-1/2 m-0 -translate-x-1/2 text-[10px] font-bold uppercase tracking-[0.22em] text-zinc-400 dark:text-zinc-500">
          Sync
        </h1>
      )}

      <div className="flex items-center gap-1">
        <div ref={settingsRef} className="relative">
          <button
            onClick={() => setSettingsOpen((open) => !open)}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
              isSettingsOpen ? 'accent-soft' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
            aria-label="설정"
            aria-expanded={isSettingsOpen}
            title="설정"
          >
            <img
              src={isSettingsOpen ? '/Settings_Active.svg' : '/Settings.svg'}
              alt=""
              className="h-4 w-4"
              aria-hidden="true"
            />
          </button>
          {isSettingsOpen && (
            <div className={`absolute top-8 max-h-[calc(100vh-3rem)] w-72 overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-4 text-left shadow-2xl dark:border-zinc-700 dark:bg-zinc-900 ${collapsed ? '-right-24' : 'right-0'}`}>
              <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">포인트 컬러</p>
              <div className="mt-3 grid grid-cols-4 gap-2">
                {([
                  ['lime', '#839b51'],
                  ['sage', '#668878'],
                  ['blue', '#6685a8'],
                  ['coral', '#b97868'],
                ] as [AccentColor, string][]).map(([color, hex]) => (
                  <button
                    key={color}
                    onClick={() => setAccentColor(color)}
                    className={`h-8 rounded-lg border-2 transition ${
                      accentColor === color ? 'border-zinc-800 dark:border-white' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`${color} 포인트 컬러`}
                  />
                ))}
              </div>
              <label className="mt-4 flex items-center justify-between gap-3 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                직접 선택
                <input
                  type="color"
                  value={customAccent}
                  onChange={(event) => setCustomAccent(event.target.value)}
                  className="h-8 w-12 cursor-pointer rounded-lg border border-zinc-200 bg-transparent p-0.5 dark:border-zinc-700"
                  aria-label="사용자 포인트 컬러"
                />
              </label>
              <RolloverSettings />
            </div>
          )}
        </div>
        <div className="mr-2">
          <button
            onClick={openPlayer}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
              isPlayerOpen && !isPlayerMinimized
                ? 'accent-soft'
                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
            aria-label="YouTube 음악"
            aria-expanded={isPlayerOpen && !isPlayerMinimized}
            title={isPlayerMinimized ? 'YouTube 음악 창 다시 열기' : 'YouTube 음악'}
          >
            <img
              src={isPlayerOpen && !isPlayerMinimized ? '/Music_Active.svg' : '/Music.svg'}
              alt=""
              className="h-4 w-4"
              aria-hidden="true"
            />
          </button>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isDarkMode}
          aria-label="다크 모드"
          onClick={toggleDarkMode}
          className={`relative h-4 w-7 rounded-full transition ${
            isDarkMode ? 'accent-bg' : 'bg-zinc-300'
          }`}
        >
          <span
            className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-transform ${
              isDarkMode ? 'translate-x-3' : 'translate-x-0'
            }`}
          />
        </button>
        <AccountMenu collapsed={collapsed} />
      </div>
    </header>
  )
}

function Workspace() {
  useTodoSchedule()
  const isCompact = useTodoStore((state) => state.isCompact)
  const isCalendarCollapsed = useCalendarStore((state) => state.isCollapsed)
  const isDarkMode = useUIStore((state) => state.isDarkMode)
  const accentColor = useUIStore((state) => state.accentColor)
  const customAccent = useUIStore((state) => state.customAccent)
  const activeTab = useUIStore((state) => state.activeTab)
  const isPlayerOpen = usePlayerStore((state) => state.isPlayerOpen)
  const isPlayerMinimized = usePlayerStore((state) => state.isPlayerMinimized)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkMode)
    document.documentElement.dataset.accent = accentColor
    const rootStyle = document.documentElement.style
    if (accentColor === 'custom') {
      rootStyle.setProperty('--accent', customAccent)
      rootStyle.setProperty('--accent-hover', `color-mix(in srgb, ${customAccent} 82%, black)`)
      rootStyle.setProperty('--accent-soft', `color-mix(in srgb, ${customAccent} 14%, white)`)
      rootStyle.setProperty('--accent-border', `color-mix(in srgb, ${customAccent} 38%, white)`)
      rootStyle.setProperty('--accent-text', `color-mix(in srgb, ${customAccent} 68%, black)`)
    } else {
      for (const property of [
        '--accent',
        '--accent-hover',
        '--accent-soft',
        '--accent-border',
        '--accent-text',
      ]) {
        rootStyle.removeProperty(property)
      }
    }
    document.body.dataset.todoCompact = String(isCompact)
    document.body.dataset.calendarCollapsed = String(isCalendarCollapsed)
  }, [accentColor, customAccent, isCalendarCollapsed, isCompact, isDarkMode])

  useEffect(() => {
    window.electronAPI?.setCalendarCollapsed(isCalendarCollapsed)
  }, [isCalendarCollapsed])

  if (isCompact) {
    return (
      <div className="flex h-screen min-w-[390px] flex-col overflow-hidden bg-[#f8f8f8] dark:bg-zinc-950">
        <div className="h-[390px] min-h-0 shrink-0">
          <TodoView />
        </div>
        {isPlayerOpen && (
          <div
            className={
              isPlayerMinimized
                ? 'fixed -left-[10000px] top-0 h-[420px] w-[360px]'
                : 'fixed right-3 top-12 z-50 h-[420px] w-[360px] rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-800'
            }
          >
            <PlayerView />
          </div>
        )}
        <PlayerBar />
      </div>
    )
  }

  return (
    <div
      className={`mx-auto flex h-screen w-full flex-col overflow-hidden bg-[#f8f8f8] transition-[max-width] duration-300 dark:bg-zinc-950 ${
        isCalendarCollapsed ? 'max-w-[376px]' : 'max-w-[1080px]'
      }`}
    >
      <AppHeader collapsed={isCalendarCollapsed} />

      <main
        className="min-h-0 flex-1 p-2"
      >
        <section className="h-full overflow-hidden rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          {activeTab === 'schedule' && <TimeTrackerView compact={isCalendarCollapsed} />}
          {activeTab === 'timer' && <TimerView />}
          {activeTab === 'todo' && <TodoView />}
          {activeTab === 'calendar' && <CalendarView />}
        </section>
      </main>

      {isPlayerOpen && (
        <div
          className={
            isPlayerMinimized
              ? 'fixed -left-[10000px] top-0 h-[420px] w-[360px]'
              : 'fixed right-3 top-12 z-50 h-[420px] w-[360px] rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-800'
          }
          aria-hidden={isPlayerMinimized}
        >
          <PlayerView />
        </div>
      )}

      <PlayerBar />
    </div>
  )
}

export default function App() {
  return (
    <SessionBoundary>
      <TimerRuntime />
      <AgendaBoundary>
        <Workspace />
      </AgendaBoundary>
    </SessionBoundary>
  )
}
