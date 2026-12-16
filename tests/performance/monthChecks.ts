import { expect, type Page } from '@playwright/test'

type Item = { id: string; title: string }

// 월 전환 시간에는 상세 창 열기와 전수 비교를 포함하지 않는다.
export async function verifyCalendar(
  page: Page,
  todos: (Item & { dueDate: string })[],
  events: (Item & { date: string })[],
): Promise<{ days: number; cells: number; todos: number; events: number; uniqueIds: number }> {
  const items = [
    ...todos.map(t => ({ id: t.id, date: t.dueDate, label: '할 일 상세 ' + t.title })),
    ...events.map(e => ({ id: e.id, date: e.date, label: '일정 상세 ' + e.title })),
  ]
  const byLabel = new Map(items.map(item => [item.label, item]))
  expect(byLabel.size).toBe(items.length)
  const ids = new Set<string>()
  const counts = { days: 0, cells: 0, todos: 0, events: 0 }
  const detail = page.getByRole('dialog', { name: '날짜 상세' })

  for (const [year, month] of [[2026, 12], [2027, 1]]) {
    if (month === 1) await page.getByRole('button', { name: '다음 달', exact: true }).click()
    const heading = `${year}년 ${month}월`
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    const dateAt = (day: number) => new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10)
    const first = 1 - new Date(dateAt(1)).getUTCDay()
    const cells = await page.locator('button[data-testid^="calendar-day-"]').evaluateAll(nodes =>
      nodes.map(node => ({
        date: node.getAttribute('data-testid')?.slice('calendar-day-'.length),
        hidden: node.firstElementChild?.children[1]?.textContent ?? '',
        labels: Array.from(node.querySelectorAll('span[title]'), row => {
          const title = row.getAttribute('title')!
          return row.querySelector('.sr-only')?.textContent?.endsWith('일정')
            ? '일정 상세 ' + title.split(' · ').at(-1)
            : '할 일 상세 ' + title
        }),
      })))
    expect(cells).toHaveLength(42)
    for (const [index, cell] of cells.entries()) {
      const date = dateAt(first + index)
      const expected = items.filter(item => item.date === date)
      expect(cell.date).toBe(date)
      // 시험 자료가 있는 날짜에는 두 종류가 모두 있어 각각 한 줄씩 노출된다.
      expect(cell.labels.map(label => label.split(' 상세 ')[0]).sort(), date)
        .toEqual(expected.length ? ['일정', '할 일'] : [])
      for (const label of cell.labels) expect(byLabel.get(label)?.date, label).toBe(date)
      expect(cell.hidden, date).toBe(expected.length > 2 ? '+' + (expected.length - 2) : '')
      counts.cells++
    }

    // 두 달에 겹쳐 표시되는 날짜는 본월에서만 상세 ID를 센다.
    for (let day = 1; day <= 31; day++) {
      const date = dateAt(day)
      await page.getByTestId('calendar-day-' + date).click()
      await expect(detail.locator('h3')).toHaveText(`${heading} ${day}일`)
      const labels = await detail.locator('button[aria-label^="할 일 상세 "], button[aria-label^="일정 상세 "]')
        .evaluateAll(rows => rows.map(row => row.getAttribute('aria-label')!))
      const actual = labels.map(label => byLabel.get(label)?.id)
      expect(actual.sort(), date).toEqual(items.filter(item => item.date === date).map(item => item.id).sort())
      for (const label of labels) {
        ids.add(byLabel.get(label)!.id)
        if (label.startsWith('할 일')) counts.todos++
        else counts.events++
      }
      counts.days++
    }
    await detail.getByRole('button', { name: '날짜 상세 닫기' }).click()
  }
  expect(ids.size).toBe(items.length)
  return { ...counts, uniqueIds: ids.size }
}
