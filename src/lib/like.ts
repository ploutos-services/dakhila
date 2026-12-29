// WHAT IS TYPED INTO A SEARCH IS TEXT: LIKE reads `%` and `_` as wildcards, so they are escaped here, and here only.
const literally = (words: string): string => words.replace(/[\\%_]/g, c => '\\' + c)

/** The LIKE pattern for a value holding these words anywhere. */
export const containing = (words: string): string => '%' + literally(words) + '%'
/** The LIKE pattern for a value beginning with these words. */
export const beginning = (words: string): string => literally(words) + '%'
