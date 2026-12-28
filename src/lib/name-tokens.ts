// A NAME AS THE WORDS A PAYMENT IS MATCHED ON: upper case, accents dropped (decomposed, combining marks removed), every
// character that is not a letter in any script or a space removed, split on spaces. "José Müller" and "JOSE MULLER"
// give the same words.
export function nameTokens(name: string): string[] {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^\p{L} ]/gu, '').split(/\s+/).filter(Boolean)
}

/** Whether two names have the same first and last word, in either order; a middle name may differ or be missing. A name
 *  of one word is nobody's: it matches nothing. */
export function sameFirstAndLastName(a: string, b: string): boolean {
  const [x, y] = [nameTokens(a), nameTokens(b)]
  if (x.length < 2 || y.length < 2) return false
  const ends = (n: string[]) => [n[0], n[n.length - 1]].sort().join(' ')
  return ends(x) === ends(y)
}

/** The candidates one of whose people has the payer's first and last name. Each name is one person's: a first name of
 *  one parent and a last name of the other are nobody's. */
export function namedAsPayer<T extends { names: string[] }>(payer: string | null, candidates: T[]): T[] {
  return payer ? candidates.filter(c => c.names.some(n => sameFirstAndLastName(n, payer))) : []
}
