import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthForm } from '@/components/auth/auth-form';

export const metadata: Metadata = { title: 'Create account · Doc Chat' };

export default function Page() {
  // AuthForm reads ?next= (search params), which needs a Suspense boundary under Cache Components.
  return (
    <Suspense>
      <AuthForm mode="signup" />
    </Suspense>
  );
}
