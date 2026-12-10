import { redirect } from 'next/navigation';

/** The app lives at /documents; signed-out visitors are sent on to /login from there. */
export default function Home() {
  redirect('/documents');
}
