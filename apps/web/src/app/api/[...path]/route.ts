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

/**
 * Headers that apply to a single connection and must not be forwarded.
 * `expect` matters in practice: clients such as curl send `Expect: 100-continue` for
 * large uploads, and Node's fetch (undici) rejects any request carrying it.
 */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'expect',
  'host',
  'content-length',
]);

/**
 * The client IP to hand to the API (used for rate limiting).
 * Next.js keeps a client-supplied X-Forwarded-For, so its entries can't be trusted on their
 * own. In production the server is started with client-ip-hop.mjs, which appends the address
 * of the peer that actually connected. Counting TRUSTED_PROXY_HOPS entries in from that last,
 * trustworthy one gives the address the outermost trusted proxy saw: the socket's own with
 * nothing in front (0), the load balancer's entry behind one (1).
 */
function clientIp(req: Request): string | undefined {
  const hops = Math.max(0, Number(process.env.TRUSTED_PROXY_HOPS ?? 0) || 0);
  const list = (req.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list[Math.max(0, list.length - 1 - hops)];
}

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
  // Use the Host the browser sent, not req.url: in the standalone server req.url carries
  // the bind address (0.0.0.0:3000), which would fail the API's same-origin check.
  headers.set(
    'x-forwarded-host',
    req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? incoming.host,
  );
  headers.set(
    'x-forwarded-proto',
    req.headers.get('x-forwarded-proto') ?? incoming.protocol.replace(':', ''),
  );

  headers.delete('x-forwarded-for');
  const ip = clientIp(req);
  if (ip) headers.set('x-forwarded-for', ip);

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
  } catch (err) {
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    console.error(
      'API proxy request failed:',
      (err as Error).message,
      cause?.code ?? cause?.message ?? '',
    );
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
