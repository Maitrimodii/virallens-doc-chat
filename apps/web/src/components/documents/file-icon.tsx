import type { DocumentFormat } from '@virallens/shared';
import { cx } from '@/lib/cx';

/** Each format gets its own colour, so a list of files can be scanned at a glance. */
const FORMATS: Record<DocumentFormat, { label: string; className: string }> = {
  pdf: {
    label: 'PDF',
    className: 'bg-rose-50 text-rose-700 ring-rose-600/15 dark:bg-rose-950/60 dark:text-rose-300',
  },
  docx: {
    label: 'DOC',
    className: 'bg-blue-50 text-blue-700 ring-blue-600/15 dark:bg-blue-950/60 dark:text-blue-300',
  },
  md: {
    label: 'MD',
    className:
      'bg-violet-50 text-violet-700 ring-violet-600/15 dark:bg-violet-950/60 dark:text-violet-300',
  },
  txt: {
    label: 'TXT',
    className: 'bg-subtle text-muted ring-line',
  },
};

export function FileIcon({ format, className }: { format: DocumentFormat; className?: string }) {
  const f = FORMATS[format];
  return (
    <span
      aria-hidden="true"
      className={cx(
        'flex size-10 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold tracking-wide ring-1 ring-inset',
        f.className,
        className,
      )}
    >
      {f.label}
    </span>
  );
}
