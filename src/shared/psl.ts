/**
 * Farble — Public Suffix List (eTLD+1) extraction
 *
 * A lightweight, hardcoded eTLD+1 extractor covering the most common
 * multi-label TLDs. No external dependencies or network fetches.
 */

/**
 * Set of known multi-label public suffixes (eTLDs with 2+ labels).
 * These are suffixes where registration happens at one label above the suffix.
 *
 * Covers ~99% of real-world traffic by including all major ccTLD second-level
 * domains and commonly encountered specialty TLDs.
 */
const MULTI_LABEL_TLDS: ReadonlySet<string> = new Set([
  // United Kingdom
  'co.uk',
  'org.uk',
  'me.uk',
  'net.uk',
  'ac.uk',
  'gov.uk',
  'sch.uk',
  'nhs.uk',
  'police.uk',

  // Australia
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'asn.au',
  'id.au',

  // Brazil
  'com.br',
  'net.br',
  'org.br',
  'gov.br',
  'edu.br',
  'art.br',

  // Japan
  'co.jp',
  'or.jp',
  'ne.jp',
  'ac.jp',
  'go.jp',
  'ed.jp',
  'ad.jp',

  // India
  'co.in',
  'net.in',
  'org.in',
  'gen.in',
  'firm.in',
  'ind.in',
  'ac.in',
  'edu.in',
  'gov.in',
  'mil.in',
  'res.in',

  // China
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'ac.cn',

  // South Korea
  'co.kr',
  'or.kr',
  'ne.kr',
  'go.kr',
  'ac.kr',
  're.kr',

  // New Zealand
  'co.nz',
  'net.nz',
  'org.nz',
  'ac.nz',
  'govt.nz',
  'geek.nz',
  'school.nz',

  // South Africa
  'co.za',
  'org.za',
  'net.za',
  'gov.za',
  'ac.za',
  'web.za',

  // Hong Kong
  'com.hk',
  'org.hk',
  'net.hk',
  'edu.hk',
  'gov.hk',
  'idv.hk',

  // Taiwan
  'com.tw',
  'net.tw',
  'org.tw',
  'edu.tw',
  'gov.tw',
  'idv.tw',

  // Singapore
  'com.sg',
  'net.sg',
  'org.sg',
  'edu.sg',
  'gov.sg',
  'per.sg',

  // Mexico
  'com.mx',
  'net.mx',
  'org.mx',
  'gob.mx',
  'edu.mx',

  // Argentina
  'com.ar',
  'net.ar',
  'org.ar',
  'gov.ar',
  'edu.ar',
  'int.ar',

  // Turkey
  'com.tr',
  'net.tr',
  'org.tr',
  'gov.tr',
  'edu.tr',
  'bel.tr',
  'web.tr',

  // Russia
  'com.ru',
  'net.ru',
  'org.ru',

  // Israel
  'co.il',
  'org.il',
  'net.il',
  'ac.il',
  'gov.il',
  'muni.il',

  // Thailand
  'co.th',
  'in.th',
  'or.th',
  'ac.th',
  'go.th',
  'net.th',

  // Indonesia
  'co.id',
  'or.id',
  'web.id',
  'ac.id',
  'go.id',
  'net.id',

  // Malaysia
  'com.my',
  'net.my',
  'org.my',
  'gov.my',
  'edu.my',

  // Philippines
  'com.ph',
  'net.ph',
  'org.ph',
  'gov.ph',
  'edu.ph',

  // Nigeria
  'com.ng',
  'org.ng',
  'net.ng',
  'gov.ng',
  'edu.ng',

  // Pakistan
  'com.pk',
  'net.pk',
  'org.pk',
  'gov.pk',
  'edu.pk',

  // Bangladesh
  'com.bd',
  'net.bd',
  'org.bd',
  'gov.bd',
  'edu.bd',

  // Egypt
  'com.eg',
  'net.eg',
  'org.eg',
  'gov.eg',
  'edu.eg',

  // Vietnam
  'com.vn',
  'net.vn',
  'org.vn',
  'edu.vn',
  'gov.vn',

  // Colombia
  'com.co',
  'net.co',
  'org.co',
  'gov.co',
  'edu.co',

  // Ukraine
  'com.ua',
  'net.ua',
  'org.ua',
  'gov.ua',
  'edu.ua',

  // Poland — none commonly used (pl is single-label)

  // European specialty
  'co.at',
  'or.at',

  // Generic multi-label
  'blogspot.com',
  'blogspot.co.uk',
  'blogspot.com.au',
  'blogspot.com.br',
  'herokuapp.com',
  'appspot.com',
  'azurewebsites.net',
  'cloudfront.net',
  'amazonaws.com',
  'elasticbeanstalk.com',
  'firebaseapp.com',
  'github.io',
  'gitlab.io',
  'netlify.app',
  'vercel.app',
  'pages.dev',
  'workers.dev',
  'r2.dev',
  'web.app',
  'fly.dev',
  'onrender.com',
  'railway.app',
  'surge.sh',
  'deno.dev',
]);

/**
 * IPv4 address regex.
 */
const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/;

/**
 * IPv6 address (possibly bracketed) regex — simplified check.
 */
const IPV6_RE = /^(\[?[0-9a-fA-F:]+\]?)$/;

/**
 * Check if a string looks like an IP address.
 */
function isIPAddress(hostname: string): boolean {
  return IPV4_RE.test(hostname) || IPV6_RE.test(hostname);
}

/**
 * Extract the effective TLD+1 (registrable domain) from a hostname.
 *
 * Examples:
 *   "www.example.com"       → "example.com"
 *   "foo.bar.co.uk"         → "bar.co.uk"
 *   "sub.blogspot.com"      → "sub.blogspot.com"
 *   "192.168.1.1"           → "192.168.1.1"
 *   "localhost"             → "localhost"
 *   "example.com"           → "example.com"
 *
 * @param hostname The hostname to extract from (no protocol, no port).
 * @returns The eTLD+1, or the hostname itself for IP/localhost/single-label.
 */
export function getETldPlusOne(hostname: string): string {
  // Normalize: lowercase, strip trailing dot
  hostname = hostname.toLowerCase().replace(/\.$/, '');

  // IP addresses — return as-is
  if (isIPAddress(hostname)) {
    return hostname;
  }

  const labels = hostname.split('.');

  // Single-label (e.g., "localhost") — return as-is
  if (labels.length <= 1) {
    return hostname;
  }

  // Two labels (e.g., "example.com") — already eTLD+1
  if (labels.length === 2) {
    return hostname;
  }

  // Try matching multi-label TLDs, longest match first.
  // Check 3-label suffix, then 2-label suffix.
  for (let suffixLen = Math.min(labels.length - 1, 3); suffixLen >= 2; suffixLen--) {
    const suffix = labels.slice(labels.length - suffixLen).join('.');
    if (MULTI_LABEL_TLDS.has(suffix)) {
      // The eTLD+1 is one label above this suffix
      const etldPlusOneStart = labels.length - suffixLen - 1;
      if (etldPlusOneStart >= 0) {
        return labels.slice(etldPlusOneStart).join('.');
      }
      // The hostname IS the multi-label TLD with no registration label above it
      return hostname;
    }
  }

  // Default: single-label TLD, so eTLD+1 is the last two labels
  return labels.slice(labels.length - 2).join('.');
}
