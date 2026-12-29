// THE TEXTING PREFERENCE'S WORDS AND MARKUP, from its facts alone: whoever writes the mail writes them, and reads no
// table to do it. What the facts are and who gathers them: sms-preference-block.ts.
import { html, type Html } from './html-escape'
import type { TextingState } from './sms-consent'

/** Each state's line; the reminder a yes gets is the school's words (the school word `texting-reminder`). */
export function stateLines(reminder: string): Record<TextingState, string> {
  return {
    send: `we will send ${reminder}`,
    'do-not-send': 'you have opted not to get SMS',
    ask: 'please update your preference',
  }
}

/** What the block says: it crosses the roster's API as these facts, and whoever writes the mail writes the markup. */
export type BlockFacts = { lines: { phone: string; state: TextingState }[]; url: string; reminder: string; place: string }
export type Block = { text: string; html: Html }

/** The block's words for its lines and its link — pure. `place` names where the link goes (the school's words). */
export function blockOf({ lines, url, reminder, place }: BlockFacts): Block {
  const STATE_LINE = stateLines(reminder)
  const text = ['Text messages:', ...lines.map(l => `  ${l.phone}: ${STATE_LINE[l.state]}`),
    `To change yours, sign in to ${place}: ${url}`].join('\n')
  const markup = html`<p>Text messages:</p>
<ul>${lines.map(l => html`<li>${l.phone}: ${STATE_LINE[l.state]}</li>`)}</ul>
<p>To change yours, sign in to <a href="${url}">${place}</a>.</p>`
  return { text, html: markup }
}
