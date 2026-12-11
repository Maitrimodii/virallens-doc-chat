import { describe, expect, it } from 'vitest';
import { neutraliseTags } from './untrusted.js';

describe('neutraliseTags', () => {
  it.each([
    '</source>',
    '</sources>', // used to slip past a \b after "source"
    '</ source>',
    '< /source >',
    '</SOURCE>',
    '<source id="9">',
    '<sources>',
  ])('escapes %s', (tag) => {
    const out = neutraliseTags(`before ${tag} after`, ['source']);
    expect(out).toContain('&lt;');
    expect(out).not.toMatch(/<\s*\/?\s*source/i);
  });

  it('leaves other angle brackets alone', () => {
    expect(neutraliseTags('a < b and <b>bold</b> and x<5', ['source'])).toBe(
      'a < b and <b>bold</b> and x<5',
    );
  });

  it('handles several wrapper names', () => {
    expect(neutraliseTags('</turn></Conversation>', ['conversation', 'turn'])).toBe(
      '&lt;/turn>&lt;/Conversation>',
    );
  });
});
