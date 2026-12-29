import { describe, it, expect } from 'vitest'
import { familyGridHtml, type FamilyGrid, type GridCell } from './family-grid'

// A quote in any value the grid writes into an attribute stays inside the attribute (CodeQL
// js/incomplete-html-attribute-sanitization).
const cell = (o: Partial<GridCell>): GridCell => ({ state: 'good', className: 'K', email: 'pupil', joinUrl: null, code: null, ...o })
const grid = (c: GridCell): FamilyGrid => ({
  familyName: 'F', members: [{ name: 'Ann" onmouseover="x', flag: 'no-email', cells: { board: [c], language: [], culture: [] } }],
  collisions: [], unexpected: [], recipients: [], greetingNames: [], rosterUrl: null, schoolName: 'S', boardName: 'B',
  departmentWords: { language: 'L', culture: 'C' }, language: 'en', colour: 'black', schoolYear: '2026–27', schoolStart: null,
  today: '2026-12-20',
})

describe('the family grid escapes what goes inside attributes', () => {
  it('escapes quotes in titles and links', () => {
    const html = String(familyGridHtml(grid(cell({
      className: `K" onmouseover="alert(1)`, classroomUrl: `https://c.example/x" onclick="y`, meetUrl: `https://m.example/'z`,
    }))))
    expect(html).not.toMatch(/" on(mouseover|click)="/)
    expect(html).toContain('&quot;')
    expect(html).not.toContain(`'z`)
  })
})
