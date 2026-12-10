/**
 * Browser-side API client. Every call goes to same-origin /api/*, which the route
 * handler streams to Express, so the session cookie is first-party and sent automatically.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const FALLBACK: Record<number, string> = {
  413: 'The file is too large.',
  429: 'Too many requests. Please wait a moment and try again.',
  502: "Can't reach the server right now. Please try again.",
  503: "Can't reach the server right now. Please try again.",
};

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, cache: 'no-store' });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (res.status === 401 && !path.startsWith('/auth/')) {
    // Session expired or logged out elsewhere: a full reload to sign-in drops all client state.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    throw new ApiError(401, 'Please sign in again.');
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      (body && typeof body.error === 'string' && body.error) ||
      FALLBACK[res.status] ||
      'Something went wrong. Please try again.';
    throw new ApiError(res.status, message);
  }
  return body as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, json('POST', body ?? {})),
  patch: <T>(path: string, body: unknown) => request<T>(path, json('PATCH', body)),
  delete: (path: string) => request<void>(path, { method: 'DELETE' }),
  upload: <T>(path: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<T>(path, { method: 'POST', body: form });
  },
};

/** URL of a stored version's file, optionally opened at a PDF page. */
export function fileUrl(versionId: string, page?: number | null): string {
  return `/api/versions/${versionId}/file${page ? `#page=${page}` : ''}`;
}
