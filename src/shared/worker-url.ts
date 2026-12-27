/**
 * Format a worker host for a URL authority. An IPv6 literal must be bracketed,
 * so a `CLAUDE_MEM_WORKER_HOST` of `::1` yields `http://[::1]:port` instead of
 * the malformed `http://::1:port`.
 *
 * Keep this module import-free: the OpenCode plugin bundle uses it, and that
 * bundle must not pull in worker-utils (tests/integrations/opencode-plugin-contract.test.ts).
 */
export function formatHostForUrl(host: string): string {
  if (host.startsWith('[') && host.endsWith(']')) return host;
  return host.includes(':') ? `[${host}]` : host;
}

/** CLAUDE_MEM_WORKER_URL is set but unusable. Never falls back to host and port. */
export class InvalidWorkerUrlError extends Error {
  override name = 'InvalidWorkerUrlError';
}

/**
 * Validate an explicit client URL for the worker API. Remote worker requests
 * carry hook data and, for spool ingestion, a bearer token, so plain HTTP is
 * only acceptable when it stays on loopback (for example, an SSH port forward).
 */
export function normalizeWorkerBaseUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return '';

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InvalidWorkerUrlError('CLAUDE_MEM_WORKER_URL must be an absolute http(s) URL');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new InvalidWorkerUrlError('CLAUDE_MEM_WORKER_URL must use http or https');
  }
  if (url.username || url.password || /[?#]/.test(url.href)) {
    throw new InvalidWorkerUrlError('CLAUDE_MEM_WORKER_URL cannot include credentials, a query, or a fragment');
  }
  if (url.protocol === 'http:' && !isLoopbackHostname(url.hostname)) {
    throw new InvalidWorkerUrlError('CLAUDE_MEM_WORKER_URL must use https for non-loopback workers');
  }

  return url.toString().replace(/\/+$/, '');
}

const IPV4_OCTET = '(?:0|[1-9]\\d?|1\\d\\d|2[0-4]\\d|25[0-5])';
const LOOPBACK_IPV4_PATTERN = new RegExp(`^127(?:\\.${IPV4_OCTET}){3}$`);
const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isLoopbackIpv6(host: string): boolean {
  const lastColon = host.lastIndexOf(':');
  let normalized = host;
  if (lastColon !== -1 && host.includes('.')) {
    const ipv4Part = host.slice(lastColon + 1);
    if (!LOOPBACK_IPV4_PATTERN.test(ipv4Part)) return false;
    const octets = ipv4Part.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${host.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = normalized.split('::');
  if (halves.length > 2) return false;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const total = left.length + right.length;
  if (halves.length === 1 ? total !== 8 : total >= 8) return false;
  const groups = [...left, ...Array<string>(8 - total).fill('0'), ...right];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return false;
  const nums = groups.map((group) => parseInt(group, 16));
  if (nums[0] === 0 && nums[1] === 0 && nums[2] === 0 && nums[3] === 0
    && nums[4] === 0 && nums[5] === 0 && nums[6] === 0 && nums[7] === 1) {
    return true;
  }
  return nums[0] === 0 && nums[1] === 0 && nums[2] === 0 && nums[3] === 0
    && nums[4] === 0 && nums[5] === 0xffff && (nums[6] >> 8) === 0x7f;
}

export function isLoopbackHostname(hostname: string): boolean {
  const raw = hostname.trim().toLowerCase();
  if (!raw) return false;
  const bracketed = raw.startsWith('[') && raw.endsWith(']');
  if (!bracketed && (raw.includes('[') || raw.includes(']'))) return false;
  const host = bracketed ? raw.slice(1, -1) : raw;
  if (bracketed) return isLoopbackIpv6(host);

  const name = host.endsWith('.') ? host.slice(0, -1) : host;
  if (name === 'localhost') return true;
  if (name.endsWith('.localhost')) {
    const prefix = name.slice(0, -'.localhost'.length);
    return prefix.length > 0 && prefix.split('.').every((label) => DNS_LABEL_PATTERN.test(label));
  }
  return LOOPBACK_IPV4_PATTERN.test(host) || isLoopbackIpv6(host);
}
