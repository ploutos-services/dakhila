// THE ONE WAY TO WRITE HTML: `html`, a tagged template. Every value put into it is escaped, quotes too, so it may stand
// inside an attribute; only another `html` result goes in whole. A list goes in piece by piece, and null, undefined and
// false write nothing. The mail port takes this type and not a string, so a body joined by hand does not compile.

const MARK = Symbol.for('dakhila.html')

/** Markup written by `html`. Made by nothing but `html` and `trusted`. */
export class Html {
  readonly [MARK] = true
  readonly #markup: string
  constructor(markup: string) { this.#markup = markup }
  toString(): string { return this.#markup }
  toJSON(): string { return this.#markup }
}

export type HtmlPart = Html | string | number | null | undefined | false | readonly HtmlPart[]

const ENTITY: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

// Known by its mark and not by its class: a build may hold this file twice.
const isHtml = (v: object): v is Html => MARK in v

function markupOf(v: HtmlPart): string {
  if (v === null || v === undefined || v === false) return ''
  if (typeof v !== 'object') return String(v).replace(/[&<>"']/g, c => ENTITY[c])
  return isHtml(v) ? v.toString() : v.map(markupOf).join('')
}

export function html(text: TemplateStringsArray, ...values: HtmlPart[]): Html {
  return new Html(text.map((t, i) => t + markupOf(values[i])).join(''))
}

/** The pieces that say something, with `between` between them. */
export function joined(parts: readonly HtmlPart[], between: Html): Html {
  const said = parts.filter(p => markupOf(p) !== '')
  return html`${said.map((p, i) => [i > 0 && between, p])}`
}

/** A text that already is markup, taken as it is. `why` says who wrote it and why it is not escaped. */
export function trusted(markup: string, why: string): Html {
  if (!why) throw new Error('markup is trusted for a reason, and none is given')
  return new Html(markup)
}
