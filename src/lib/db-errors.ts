function pgCause(err: unknown): { code?: string; constraint?: string } | null {
  const cause = (err as { cause?: unknown } | null)?.cause
  return cause && typeof cause === 'object' ? cause as { code?: string; constraint?: string } : null
}

export function isDuplicateEmailError(err: unknown): boolean {
  const cause = pgCause(err)
  return cause?.code === '23505' && cause?.constraint === 'persons_tenant_email_unique'
}

/** A phone number another live person already holds (persons_tenant_phone_unique). */
export function isDuplicatePhoneError(err: unknown): boolean {
  const cause = pgCause(err)
  return cause?.code === '23505' && cause?.constraint === 'persons_tenant_phone_unique'
}

const DUPLICATE_EMAIL_MESSAGE = "That email is already registered in the system. If it's yours, log in with it instead of adding it here; otherwise use a different email."

/** What a person is told when the number they typed belongs to someone else. */
export const DUPLICATE_PHONE_MESSAGE = 'That phone number already belongs to someone in the roster. Every adult needs their own number; leave it blank for a child.'

/** The words for a save the store refused because another live person holds the address or the number; any other failure
 *  is thrown as it is. */
export function takenByAnother(err: unknown): { error: string } {
  if (isDuplicateEmailError(err)) return { error: DUPLICATE_EMAIL_MESSAGE }
  if (isDuplicatePhoneError(err)) return { error: DUPLICATE_PHONE_MESSAGE }
  throw err
}
