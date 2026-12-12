import 'server-only';

/** The API's address, read at runtime (not build time), so one image works anywhere. */
export const apiBase = (): string => process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/**
 * Marks a server-side request to the API as coming from this web server. Where the API has
 * a public URL (Render), it refuses requests without this secret. Set PROXY_SHARED_SECRET to
 * the same value on both services; locally it is unset and nothing is added. Overwrites any
 * value a browser may have sent.
 */
export function withProxySecret(headers: Headers): Headers {
  headers.delete('x-proxy-secret');
  const secret = process.env.PROXY_SHARED_SECRET;
  if (secret) headers.set('x-proxy-secret', secret);
  return headers;
}
