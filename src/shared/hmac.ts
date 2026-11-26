/**
 * Farble — HMAC-SHA256 utilities using Web Crypto API (SubtleCrypto).
 */

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new Error('Hex string must have even length');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function toKeyBytes(key: string | Uint8Array): Uint8Array {
  return typeof key === 'string' ? new TextEncoder().encode(key) : key;
}

/**
 * Generate a 32-byte (256-bit) random session secret as a 64-character hex string.
 */
export async function generateSessionSecret(): Promise<string> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Compute HMAC-SHA256(key, message) returning the raw ArrayBuffer.
 */
export async function hmacSHA256(
  key: string | Uint8Array,
  message: string
): Promise<ArrayBuffer> {
  const keyBytes = toKeyBytes(key);
  const msgBytes = new TextEncoder().encode(message);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  return crypto.subtle.sign('HMAC', cryptoKey, msgBytes);
}

/**
 * Compute HMAC-SHA256(key, message) returning a 64-character lowercase hex string.
 */
export async function hmacSHA256Hex(
  key: string | Uint8Array,
  message: string
): Promise<string> {
  const sig = await hmacSHA256(key, message);
  return bytesToHex(new Uint8Array(sig));
}

/**
 * Derive a per-site 32-byte hex seed from the session secret and top-level eTLD+1.
 */
export async function deriveSiteSeed(
  sessionSecret: string | Uint8Array,
  site: string
): Promise<string> {
  return hmacSHA256Hex(sessionSecret, `farble:site:${site}`);
}

/**
 * Derive a per-module 32-byte hex sub-seed from the site seed and module name.
 */
export async function deriveModuleSeed(
  siteSeed: string,
  moduleName: string
): Promise<string> {
  return hmacSHA256Hex(siteSeed, `farble:module:${moduleName}`);
}
