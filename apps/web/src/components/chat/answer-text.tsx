'use client';

import { Fragment, type ReactNode } from 'react';

/**
 * Renders an answer: paragraphs, bullet/numbered lists, **bold**, and [n] citations as
 * buttons. Output is plain React text (never HTML), so model or document text can't
 * inject markup.
 */
export function AnswerText({
  text,
  citationNumbers,
  onCite,
}: {
  text: string;
  citationNumbers: Set<number>;
  onCite: (n: number) => void;
}) {
  const blocks = text.trim().split(/\n\s*\n/);
  return (
    <div className="space-y-3 leading-relaxed">
      {blocks.map((block, i) => {
        const lines = block.split('\n').filter((l) => l.trim());
        const bullet = lines.every((l) => /^\s*[-*•]\s+/.test(l));
        const numbered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l));
        if (lines.length && (bullet || numbered)) {
          const Tag = numbered ? 'ol' : 'ul';
          return (
            <Tag key={i} className={`space-y-1 pl-5 ${numbered ? 'list-decimal' : 'list-disc'}`}>
              {lines.map((l, j) => (
                <li key={j}>
                  {inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ''), citationNumbers, onCite)}
                </li>
              ))}
            </Tag>
          );
        }
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l, citationNumbers, onCite)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

const TOKEN = /(\*\*[^*]+\*\*|\[\d+(?:\s*,\s*\d+)*\])/g;

function inline(line: string, valid: Set<number>, onCite: (n: number) => void): ReactNode[] {
  return line.split(TOKEN).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    const m = /^\[(\d+(?:\s*,\s*\d+)*)\]$/.exec(part);
    if (m) {
      const nums = m[1]!.split(',').map((s) => Number(s.trim()));
      return (
        <span key={i} className="whitespace-nowrap">
          {nums.map((n) =>
            valid.has(n) ? (
              <CitationChip key={n} n={n} onClick={() => onCite(n)} />
            ) : (
              <Fragment key={n} />
            ),
          )}
        </span>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

export function CitationChip({
  n,
  onClick,
  active,
}: {
  n: number;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Show source ${n}`}
      className={`mx-0.5 inline-flex h-5 min-w-5 -translate-y-0.5 items-center justify-center rounded-md px-1 align-baseline text-[11px] font-semibold transition-colors ${
        active
          ? 'bg-indigo-600 text-white'
          : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950 dark:text-indigo-300 dark:hover:bg-indigo-900'
      }`}
    >
      {n}
    </button>
  );
}
