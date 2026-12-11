/** Joins class names, skipping falsy ones. Plain module: usable from server and client components. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}
