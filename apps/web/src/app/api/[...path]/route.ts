/**
 * Same-origin proxy: the browser only ever talks to this Next.js server, which
 * forwards /api/* to the Express API. That keeps the session cookie first-party
 * (no cross-site cookie or CORS setup) in local Docker and on the hosted deploy.
 *
 * Implemented as a route handler instead of `rewrites` because rewrites are
 * resolved at build time, and the API address must be configurable at runtime.
 * Request and response bodies are streamed, so large uploads and SSE chat
 * streams pass through without buffering.
 */

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

function apiBase(): string {
  return process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
}

async function forward(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const incoming = new URL(req.url);
  const target = new URL(`/${path.map(encodeURIComponent).join('/')}${incoming.search}`, apiBase());

  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers.set(key, value);
  });
  headers.set('x-forwarded-host', incoming.host);
  headers.set('x-forwarded-proto', incoming.protocol.replace(':', ''));

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      redirect: 'manual',
      cache: 'no-store',
      signal: req.signal,
      // Required by Node's fetch when streaming a request body.
      ...(hasBody ? { duplex: 'half' } : {}),
    } as RequestInit);
  } catch {
    return Response.json({ error: 'The API is unreachable. Is it running?' }, { status: 502 });
  }

  const resHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase()) && key.toLowerCase() !== 'set-cookie') {
      resHeaders.set(key, value);
    }
  });
  // Preserve every Set-Cookie header individually.
  for (const cookie of upstream.headers.getSetCookie()) resHeaders.append('set-cookie', cookie);

  return new Response(upstream.body, { status: upstream.status, headers: resHeaders });
}

export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
