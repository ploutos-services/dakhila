// WHAT A CALLER REACHES: every row of the tenant, or their own parts. The parts stand together, since a teacher who is a
// parent holds both sides; a part a decision does not fill reaches nothing, so a body that reads it answers nothing.
export type Own = {
  /** Their family's id. */
  family: string | null
  /** The students of the classes they teach. */
  students: readonly string[]
  /** The classes they teach, or their own children are in. */
  classes: ReadonlySet<string>
  /** The classes they teach, alone. */
  taught: ReadonlySet<string>
  /** The people of their direct family, in a genealogy. */
  tree: ReadonlySet<string>
}
export type Reach = 'all' | Own

/** Admitted, and reaching no row but what the body finds by the caller's own address. */
export const NOTHING: Own = { family: null, students: [], classes: new Set(), taught: new Set(), tree: new Set() }

export const own = (parts: Partial<Own>): Own => ({ ...NOTHING, ...parts })
