import { Layers, Quote, ShieldCheck } from 'lucide-react';
import { Suspense } from 'react';
import { RedirectIfSignedIn } from '@/components/auth/redirect-if-signed-in';
import { ReloadOnRestore } from '@/components/shell/reload-on-restore';
import { Logo, LogoMark } from '@/components/shell/logo';

const POINTS = [
  {
    icon: Quote,
    title: 'Every answer is cited',
    text: 'Each claim links to the exact passage and page it came from.',
  },
  {
    icon: ShieldCheck,
    title: 'No guessing',
    text: "If your documents don't say, you're told so instead of getting a made-up answer.",
  },
  {
    icon: Layers,
    title: 'Private and versioned',
    text: 'Only you can see your files. Upload a new version and answers switch when it is ready.',
  },
];

export default function AuthLayout({ children }: LayoutProps<'/'>) {
  return (
    <main className="grid min-h-dvh bg-canvas lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <Suspense>
        <RedirectIfSignedIn />
      </Suspense>
      <ReloadOnRestore />
      <section className="relative hidden overflow-hidden bg-indigo-950 text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,var(--color-indigo-600)_0%,transparent_60%)] opacity-60"
        />
        <div className="relative flex items-center gap-2.5">
          <LogoMark className="size-9 ring-white/20" />
          <span className="text-lg font-semibold tracking-tight">Doc Chat</span>
        </div>
        <div className="relative max-w-md space-y-8">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight">
            Ask your documents.
            <br />
            <span className="text-indigo-300">Get answers you can check.</span>
          </h2>
          <ul className="space-y-5">
            {POINTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
                  <Icon className="size-4.5 text-indigo-200" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-medium">{title}</p>
                  <p className="text-sm text-indigo-200/80">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-indigo-300/70">PDF, Word, text and Markdown files.</p>
      </section>

      <section className="flex flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm space-y-8">
          <Logo className="lg:hidden" />
          {children}
        </div>
      </section>
    </main>
  );
}
