import Link from 'next/link';

export default function AuthLayout({ children }: LayoutProps<'/'>) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 px-4 dark:bg-zinc-950">
      <Link href="/" className="mb-6 text-xl font-semibold tracking-tight">
        Doc Chat
      </Link>
      <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        {children}
      </div>
      <p className="mt-6 max-w-sm text-center text-xs text-zinc-500">
        Answers come only from your own documents, with a citation for every claim.
      </p>
    </main>
  );
}
