/**
 * Preloaded by the production server (`node --import ./client-ip-hop.mjs server.js`).
 *
 * Next.js only fills X-Forwarded-For from the socket when the header is missing, so a client
 * can send its own and pick any IP it likes, dodging the API's per-IP rate limits. Here this
 * server acts as one more proxy hop: it appends the address of whoever actually connected.
 * The /api proxy route then counts TRUSTED_PROXY_HOPS entries in from that last one, so with
 * nothing in front (0) the IP is the socket's, and behind a load balancer (1) it is the one
 * the load balancer appended.
 */
import http from 'node:http';

const createServer = http.createServer;
http.createServer = function (...args) {
  const i = args.findIndex((a) => typeof a === 'function');
  if (i !== -1) {
    const listener = args[i];
    args[i] = function (req, res) {
      const peer = (req.socket.remoteAddress ?? 'unknown').replace(/^::ffff:/, '');
      const prior = req.headers['x-forwarded-for'];
      req.headers['x-forwarded-for'] = prior ? `${prior}, ${peer}` : peer;
      return listener.call(this, req, res);
    };
  }
  return createServer.apply(this, args);
};
