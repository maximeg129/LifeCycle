import { describe, it, expect } from 'vitest'
import { stripHtmlToText, truncateForPrompt } from './page-text'

describe('stripHtmlToText', () => {
  it('removes tags but keeps their text content', () => {
    expect(stripHtmlToText('<h1>Title</h1><p>Some <b>bold</b> text.</p>')).toBe('Title Some bold text.')
  })

  it('removes script and style blocks entirely, including their content', () => {
    const html = '<p>Before</p><script>var x = 1;</script><style>.a{color:red}</style><p>After</p>'
    expect(stripHtmlToText(html)).toBe('Before After')
  })

  it('removes HTML comments', () => {
    expect(stripHtmlToText('<p>A</p><!-- hidden note --><p>B</p>')).toBe('A B')
  })

  it('decodes common HTML entities', () => {
    expect(stripHtmlToText('<p>Caf&eacute;? &amp; more &lt;tag&gt; &quot;quoted&quot; &#39;single&#39;</p>')).toBe(
      'Caf&eacute;? & more <tag> "quoted" \'single\''
    )
  })

  it('collapses runs of whitespace into single spaces and trims', () => {
    expect(stripHtmlToText('<p>  A   \n\n  B  </p>')).toBe('A B')
  })

  it('returns an empty string for empty input', () => {
    expect(stripHtmlToText('')).toBe('')
  })
})

describe('truncateForPrompt', () => {
  it('returns the text unchanged when under the limit', () => {
    expect(truncateForPrompt('short text', 100)).toBe('short text')
  })

  it('truncates at the last space before the limit, appending an ellipsis', () => {
    const text = 'one two three four five six seven eight nine ten'
    const result = truncateForPrompt(text, 20)
    expect(result.endsWith('…')).toBe(true)
    expect(result.length).toBeLessThanOrEqual(21)
    expect(result).not.toContain('  ')
  })

  it('cuts mid-word rather than losing most of the text when no space exists near the limit', () => {
    const text = 'a'.repeat(50)
    const result = truncateForPrompt(text, 20)
    expect(result).toBe(`${'a'.repeat(20)}…`)
  })

  it('uses the default max length when none is given', () => {
    const text = 'x'.repeat(10000)
    const result = truncateForPrompt(text)
    expect(result.length).toBeLessThan(10000)
  })
})
