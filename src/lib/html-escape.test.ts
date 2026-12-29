import { describe, expect, it } from 'vitest'
import { html, joined, trusted } from './html-escape'

const typed = `<img src=x onerror="a('b')"> & co`
const escaped = '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt; &amp; co'

describe('html', () => {
  it('escapes every value, and takes its own result whole', () => {
    expect(String(html`<p title="${typed}">${typed}</p>`)).toBe(`<p title="${escaped}">${escaped}</p>`)
    expect(String(html`<ul>${[1, 2].map(n => html`<li>${n}</li>`)}</ul>`)).toBe('<ul><li>1</li><li>2</li></ul>')
  })
  it('escapes a string inside a list, and writes nothing for what is absent', () => {
    expect(String(html`${['<b>', html`<b>`]}${null}${undefined}${false}${0}`)).toBe('&lt;b&gt;<b>0')
  })
  it('is not fooled by a value shaped like its result', () => {
    const posing = JSON.parse('{"markup":"<b>","length":0}') as never
    expect(() => html`${posing}`).toThrow()
  })
  it('joins the pieces that say something', () => {
    expect(String(joined(['a', null, '', html`<i>b</i>`], html`<br>`))).toBe('a<br><i>b</i>')
  })
  it('trusts nothing without a reason', () => {
    expect(String(trusted('<b>x</b>', 'the letter typed at Compose Email'))).toBe('<b>x</b>')
    expect(() => trusted('<b>x</b>', '')).toThrow()
  })
})
