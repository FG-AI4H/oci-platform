import { isIPv4, isIPv6 } from 'node:net';

/**
 * The client address to rate-limit by (#631; the platform-wide case is #614).
 *
 * Fastify's `request.ip`, with `trustProxy: true`, is the **leftmost**
 * `X-Forwarded-For` entry: whatever the caller wrote there. Keyed on that, a
 * caller escapes any per-IP limit by sending a new header each time.
 *
 * `request.ips` lists the chain nearest first: the socket peer (the load
 * balancer), then `X-Forwarded-For` from right to left. Every proxy we run
 * appends the address it received from, so the **first public address from
 * the near end** is the last one a proxy of ours wrote: the real client. What a
 * caller forges sits further along and is never read.
 *
 * Skipped on the way: private, loopback, link-local and shared (CGNAT)
 * addresses (the load balancer, the web tasks) and `TRUSTED_PROXY_IPS`
 * (comma-separated), for our own public egress addresses: the web app calls
 * the API through its public URL, so its requests arrive from the NAT
 * gateways' addresses, followed by the visitor's address it forwards.
 *
 * When everything is private (a local stack), the socket peer is used.
 */
export function clientIp(
  req: { ip?: string; ips?: readonly string[] },
  trustedProxies: ReadonlySet<string> = trustedProxyIps(),
): string {
  const chain = req.ips && req.ips.length > 0 ? req.ips : req.ip ? [req.ip] : [];
  for (const raw of chain) {
    const ip = normalise(raw);
    if (!ip || trustedProxies.has(ip) || isNonPublic(ip)) continue;
    return ip;
  }
  return normalise(chain[0] ?? '') || 'unknown';
}

let cachedProxies: { env: string | undefined; set: ReadonlySet<string> } | null = null;

export function trustedProxyIps(
  env: string | undefined = process.env.TRUSTED_PROXY_IPS,
): ReadonlySet<string> {
  if (cachedProxies && cachedProxies.env === env) return cachedProxies.set;
  const set = new Set(
    (env ?? '')
      .split(',')
      .map((s) => normalise(s.trim()))
      .filter((s): s is string => s !== ''),
  );
  cachedProxies = { env, set };
  return set;
}

/** Lower-case, IPv4-mapped IPv6 unwrapped; empty when not an address. */
function normalise(raw: string): string {
  let ip = raw.trim().toLowerCase();
  if (ip.startsWith('::ffff:') && isIPv4(ip.slice(7))) ip = ip.slice(7);
  return isIPv4(ip) || isIPv6(ip) ? ip : '';
}

function isNonPublic(ip: string): boolean {
  if (isIPv4(ip)) {
    const [a = 0, b = 0] = ip.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  return (
    ip === '::1' ||
    ip === '::' ||
    /^f[cd][0-9a-f]{0,2}:/.test(ip) || // fc00::/7 unique local
    /^fe[89ab][0-9a-f]?:/.test(ip) // fe80::/10 link-local
  );
}
