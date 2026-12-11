import { MessageSquareText } from 'lucide-react';
import { cx } from '@/lib/cx';

/** The product mark: a speech bubble with lines of text, on the brand colour. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-sm ring-1 ring-indigo-700/20',
        className ?? 'size-8',
      )}
    >
      <MessageSquareText className="size-[55%]" strokeWidth={2.25} />
    </span>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      <span className="text-[15px] font-semibold tracking-tight text-ink">Doc Chat</span>
    </span>
  );
}
