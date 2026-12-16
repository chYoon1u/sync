export interface CalendarEvent {
  id: string
  calendarId?: string
  title: string
  date: string
  startTime?: string
  endTime?: string
  color?: string
  description?: string
  version?: number
  deletedAt?: string
}

export type EventDraft = Omit<CalendarEvent, 'id' | 'version' | 'deletedAt'>

export interface EventRevision extends EventDraft {
  version: number
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'BASELINE'
  editorId?: string
  editorName?: string
  changedAt: string
}

export type CalendarRole = 'OWNER' | 'EDITOR' | 'VIEWER'
export type InviteRole = Exclude<CalendarRole, 'OWNER'>

export interface CalendarMember {
  userId: string
  displayName: string
  email: string
  role: CalendarRole
}

export interface SharedCalendar {
  id: string
  name: string
  role: CalendarRole
  members: CalendarMember[]
  pending: { id: string; email: string; role: InviteRole }[]
}

export interface CalendarInvitation {
  id: string
  calendarId: string
  calendarName: string
  inviterName: string
  role: InviteRole
}
