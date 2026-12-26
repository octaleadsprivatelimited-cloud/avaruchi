import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { Reader } from 'mmdb-lib';

// DB-IP Country Lite, December 2026, CC BY 4.0. See HOSTINGER.md.
let countries;
try {
  countries = new Reader(gunzipSync(readFileSync(new URL('./dbip-country-lite.mmdb.gz', import.meta.url))));
} catch {
  console.error('Delivery country database unavailable. US notice disabled.');
}

export function deliveryRegion(req, authenticatedProxy) {
  // HCDN appends the connecting address last. Never take a client-supplied prefix.
  // authorizeCommerceProxy replaces XFF with its verified address in proxy mode.
  const forwarded = req.headers['x-forwarded-for'];
  const ip = typeof forwarded === 'string'
    ? forwarded.split(',').at(-1).trim()
    : authenticatedProxy ? undefined : req.headers['x-real-ip'];
  if (!countries || typeof ip !== 'string' || !isIP(ip)) return null;
  try {
    const code = countries.get(ip)?.country?.iso_code;
    return code ? code === 'US' : null;
  } catch {
    return null;
  }
}
