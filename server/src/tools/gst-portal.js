/**
 * Client for the GST portal's public (pre-login) "Search Taxpayer" filing endpoints.
 * Port of the original Python gst_portal.py. Behind a corporate proxy, set HTTPS_PROXY and start Node
 * with --use-env-proxy (see docs/DEPLOYMENT.md).
 */
const BASE = 'https://services.gst.gov.in/services';
const SEARCH_URL = `${BASE}/searchtp`;

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][Z1-9A-J][0-9A-Z]$/;
export const normaliseGstin = (v) => String(v ?? '').trim().toUpperCase();

export class GSTPortalError extends Error {}

const RESET_CODES = new Set(['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE']);

function networkHint() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!proxy) return 'This server connects directly; if it needs a proxy for the internet, set HTTPS_PROXY in server\\.env and restart.';
  if (!process.execArgv.includes('--use-env-proxy') && process.env.NODE_USE_ENV_PROXY !== '1') {
    return 'HTTPS_PROXY is set but Node was not started with --use-env-proxy, so it is ignored.';
  }
  return `Check that the proxy ${proxy} allows services.gst.gov.in.`;
}

export class GSTPortalClient {
  cookies = new Map();
  ready = false;

  async #request(url, { method = 'GET', body, accept = 'application/json, text/plain, */*' } = {}) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetch(url, {
          method,
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(30_000),
          headers: {
            Accept: accept,
            Referer: SEARCH_URL,
            'User-Agent': 'Mozilla/5.0 (compatible; LocalGSTFilingDashboard/1.0)',
            'X-Requested-With': 'XMLHttpRequest',
            ...(body && { 'Content-Type': 'application/json;charset=UTF-8' }),
            Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
          },
        });
      } catch (e) {
        const code = e.cause?.code || e.cause?.cause?.code || e.name;
        // A reset POST is safe to resend: at worst the portal reports the CAPTCHA as used/wrong.
        const retry = attempt < 2 && (method === 'GET' || RESET_CODES.has(code));
        console.warn(`[gst] ${method} ${url.split('?')[0]} failed (${code}${retry ? ', retrying' : ''})`, e.cause?.message ?? '');
        if (retry) {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          continue;
        }
        throw new GSTPortalError(`Could not reach the GST portal (${code}). ${networkHint()}`);
      }
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(';');
        const i = pair.indexOf('=');
        this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
      }
      if ([502, 503, 504].includes(res.status) && method === 'GET' && attempt < 2) {
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
        continue;
      }
      if (res.status === 503) throw new GSTPortalError('The GST portal is temporarily unavailable (HTTP 503). Please retry shortly.');
      if (!res.ok) throw new GSTPortalError(`The GST portal returned HTTP ${res.status}.`);
      return res;
    }
  }

  async #json(url, opts) {
    const res = await this.#request(url, opts);
    let data;
    try {
      data = await res.json();
    } catch {
      throw new GSTPortalError('The GST portal returned an unexpected (non-JSON) response.');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new GSTPortalError('The GST portal returned an unexpected response.');
    return data;
  }

  async #ensureSession() {
    if (this.ready) return;
    await this.#request(SEARCH_URL, { accept: 'text/html' });
    this.ready = true;
  }

  async getCaptchaImage() {
    await this.#ensureSession();
    const res = await this.#request(`${BASE}/captcha?rnd=${Math.random()}`, { accept: 'image/*' });
    if (!res.headers.get('content-type')?.toLowerCase().startsWith('image/')) throw new GSTPortalError('The GST portal did not return a CAPTCHA image.');
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new GSTPortalError('The GST portal returned an empty CAPTCHA image.');
    return buf;
  }

  /** @returns {Promise<{label: string, value: string}[]>} */
  async getFilingYears(gstin) {
    await this.#ensureSession();
    const data = await this.#json(`${BASE}/api/dropdownfinyear?gstin=${encodeURIComponent(gstin)}`);
    if (data.status !== 1) throw new GSTPortalError(`The GST portal could not load filing years (status ${data.status ?? 'unknown'}).`);
    if (!Array.isArray(data.data)) throw new GSTPortalError('The GST portal returned an unexpected filing-years response.');
    return data.data.filter((y) => y?.value).map((y) => ({ label: String(y.year ?? y.value), value: String(y.value) }));
  }

  /** Raw portal payload; errorCode SWEB_9000 means the CAPTCHA was wrong. */
  async getFilings(gstin, fy, captcha) {
    await this.#ensureSession();
    return this.#json(`${BASE}/api/search/taxpayerReturnDetails`, { method: 'POST', body: { gstin, captcha, fy } });
  }
}

/** Table rows from the portal's `filingStatus` response shape. */
export function filingRows(payload) {
  const rows = Array.isArray(payload?.filingStatus) ? payload.filingStatus[0] : null;
  return Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : [];
}
