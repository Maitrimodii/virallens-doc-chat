/**
 * Untrusted text (document content, earlier answers) is wrapped in our own XML-style tags in
 * prompts. This escapes the `<` of anything in the text that could read as one of those tags
 * opening or closing, so the text can't end its wrapper and pose as instructions.
 *
 * Deliberately loose: any case, whitespace inside the tag (`</ source>`), and any name that
 * merely starts with a wrapper name (`</sources>`, `<source_9>`) are all caught. The model
 * reads `&lt;` fine, and other `<` (as in "a < b") are left alone.
 */
export function neutraliseTags(text: string, names: readonly string[]): string {
  const pattern = new RegExp(`<(?=\\s*/?\\s*(?:${names.join('|')}))`, 'gi');
  return text.replace(pattern, '&lt;');
}
