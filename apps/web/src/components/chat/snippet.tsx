import { Fragment } from 'react';

const isRow = (line: string) => line.trim().startsWith('|') && line.trim().endsWith('|');
const isSeparator = (line: string) => /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line);
const cells = (line: string) =>
  line
    .trim()
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());

/**
 * A cited passage. Tables were extracted as Markdown rows, so they are shown as real
 * tables again; everything else is plain text. Rendered as React text, never HTML.
 */
export function Snippet({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: (
    { kind: 'table'; rows: string[][]; header: boolean } | { kind: 'text'; text: string }
  )[] = [];
  for (let i = 0; i < lines.length;) {
    if (isRow(lines[i]!)) {
      const group: string[] = [];
      while (i < lines.length && isRow(lines[i]!)) group.push(lines[i++]!);
      const header = group.length > 1 && isSeparator(group[1]!);
      blocks.push({ kind: 'table', header, rows: group.filter((l) => !isSeparator(l)).map(cells) });
    } else {
      const group: string[] = [];
      while (i < lines.length && !isRow(lines[i]!)) group.push(lines[i++]!);
      const t = group.join('\n').trim();
      if (t) blocks.push({ kind: 'text', text: t });
    }
  }

  return (
    <div className="space-y-3">
      {blocks.map((b, i) =>
        b.kind === 'text' ? (
          <p key={i} className="whitespace-pre-wrap">
            {b.text}
          </p>
        ) : (
          <div key={i} className="overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full text-left text-xs">
              <tbody>
                {b.rows.map((row, r) => {
                  const Cell = b.header && r === 0 ? 'th' : 'td';
                  return (
                    <tr
                      key={r}
                      className={
                        b.header && r === 0 ? 'bg-subtle font-medium' : 'border-t border-line'
                      }
                    >
                      {row.map((c, j) => (
                        <Fragment key={j}>
                          <Cell className="px-2 py-1.5 align-top">{c}</Cell>
                        </Fragment>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ),
      )}
    </div>
  );
}
