import dns from 'node:dns';
import { BlockList, isIP } from 'node:net';

// Cloud metadata services and other link-local addresses.
const blocked = new BlockList();
blocked.addSubnet('169.254.0.0', 16, 'ipv4');
blocked.addAddress('100.100.100.200', 'ipv4');
blocked.addSubnet('fe80::', 10, 'ipv6');
blocked.addAddress('fd00:ec2::254', 'ipv6');
// The same IPv4 range through NAT64.
blocked.addSubnet('64:ff9b::a9fe:0', 112, 'ipv6');

export function isBlockedAddress(address) {
  const family = isIP(address);
  // BlockList also matches IPv4-mapped IPv6 addresses against the IPv4 rules.
  return family !== 0 && blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

function blockedError() {
  const error = new Error('cloud metadata and link-local addresses are not checked');
  error.code = 'BLOCKED_ADDRESS';
  return error;
}

const list = (value) => String(value || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);

/** CHS_AUTH ("user:password") and the hosts it may be sent to. */
export function readAuth(env = process.env) {
  const value = env.CHS_AUTH || '';
  if (!value) {
    return { auth: undefined, hosts: [] };
  }

  const colon = value.indexOf(':');
  return {
    auth: colon === -1 ? { username: value, password: '' } : { username: value.slice(0, colon), password: value.slice(colon + 1) },
    hosts: list(env.CHS_AUTH_HOSTS)
  };
}

/**
 * Wraps fetch and dns.lookup for this process. The library fetches every
 * redirect hop separately, so each hop is covered. Names are checked in the
 * lookup the connection itself uses, so DNS can't change in between.
 */
export function guardNetwork(env = process.env) {
  const { hosts } = readAuth(env);
  const originalFetch = globalThis.fetch;
  const originalLookup = dns.lookup;

  globalThis.fetch = async (input, init = {}) => {
    const { hostname } = new URL(input);
    if (isBlockedAddress(hostname.replace(/^\[|\]$/g, ''))) {
      throw new TypeError('fetch failed', { cause: blockedError() });
    }

    // The library sends the password to every host it's asked to check.
    if (init.headers?.Authorization && !hosts.includes(hostname.toLowerCase())) {
      const headers = { ...init.headers };
      delete headers.Authorization;
      return originalFetch(input, { ...init, headers });
    }

    return originalFetch(input, init);
  };

  dns.lookup = (hostname, options, callback) => {
    const done = typeof options === 'function' ? options : callback;
    const settings = typeof options === 'function' ? {} : options;

    return originalLookup(hostname, settings, (error, address, family) => {
      const addresses = Array.isArray(address) ? address.map((entry) => entry.address) : [address];
      if (!error && addresses.some(isBlockedAddress)) {
        done(blockedError());
        return;
      }

      done(error, address, family);
    });
  };
}
