import type { NextApiRequest, NextApiResponse } from 'next';
import http from 'http';
import https from 'https';
import { URL } from 'url';

export const config = {
  api: {
    responseLimit: false,
    bodyParser: false,
  },
};

const STRIP_RES_HEADERS = new Set([
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
  'strict-transport-security',
  'permissions-policy',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
]);

const STRIP_REQ_HEADERS = new Set([
  'host', 'connection', 'content-length', 'transfer-encoding',
  'te', 'trailer', 'upgrade', 'proxy-authorization', 'proxy-connection',
]);

// Per-session cookie jars: sessionId -> hostname -> cookie-string
const sessionCookieStore = new Map<string, Map<string, string>>();

function getSessionCookies(sessionId: string, hostname: string): string {
  const jar = sessionCookieStore.get(sessionId);
  return jar?.get(hostname) || '';
}

function setSessionCookies(sessionId: string, hostname: string, headers: string[]) {
  if (!sessionCookieStore.has(sessionId)) sessionCookieStore.set(sessionId, new Map());
  const jar = sessionCookieStore.get(sessionId)!;
  const existing = jar.get(hostname) || '';
  const pairs = new Map<string, string>();
  existing.split(';').forEach(c => {
    const [k, ...v] = c.trim().split('=');
    if (k?.trim()) pairs.set(k.trim(), v.join('='));
  });
  for (const h of headers) {
    const part = h.split(';')[0].trim();
    const eq = part.indexOf('=');
    if (eq > 0) pairs.set(part.slice(0, eq).trim(), part.slice(eq + 1));
  }
  jar.set(hostname, [...pairs.entries()].map(([k, v]) => `${k}=${v}`).join('; '));
}

function rewriteBody(body: string, contentType: string, targetUrl: URL, sessionId: string, sessionName: string): string {
  const sp = `session=${encodeURIComponent(sessionId)}&sname=${encodeURIComponent(sessionName)}`;
  const mkProxy = (raw: string) => {
    try { return `/api/proxy?url=${encodeURIComponent(new URL(raw, targetUrl.href).href)}&${sp}`; }
    catch { return raw; }
  };

  if (contentType.includes('text/html')) {
    body = body.replace(/<head([^>]*)>/i, `<head$1>\n<base href="${targetUrl.href}">`);

    const script = `<script data-ms="1">
(function(){
  var NS='ms_${sessionId}_';
  var PROXY='/api/proxy?${sp}&url=';
  function iso(store){return{setItem:function(k,v){try{store.setItem(NS+k,v)}catch(e){}},getItem:function(k){try{return store.getItem(NS+k)}catch(e){return null}},removeItem:function(k){try{store.removeItem(NS+k)}catch(e){}},clear:function(){try{for(var i=store.length-1;i>=0;i--){var k=store.key(i);if(k&&k.indexOf(NS)===0)store.removeItem(k)}}catch(e){}},get length(){var n=0;try{for(var i=0;i<store.length;i++){var k=store.key(i);if(k&&k.indexOf(NS)===0)n++}}catch(e){}return n},key:function(idx){var n=0;try{for(var i=0;i<store.length;i++){var k=store.key(i);if(k&&k.indexOf(NS)===0){if(n===idx)return k.slice(NS.length);n++}}}catch(e){}return null}}}
  try{Object.defineProperty(window,'localStorage',{value:iso(localStorage),writable:false})}catch(e){}
  try{Object.defineProperty(window,'sessionStorage',{value:iso(sessionStorage),writable:false})}catch(e){}
  try{var _open=indexedDB.open.bind(indexedDB);indexedDB.open=function(n,v){return _open(NS+n,v)}}catch(e){}
  document.addEventListener('click',function(e){
    var a=e.target&&e.target.closest?e.target.closest('a'):null;
    if(!a)return;
    var h=a.getAttribute('href');
    if(!h||h[0]==='#'||/^(javascript|mailto|tel):/.test(h))return;
    var t=a.target;
    if(t&&t!=='_self'&&t!=='_top'&&t!=='_parent')return;
    try{var abs=new URL(h,location.href);e.preventDefault();location.href=PROXY+encodeURIComponent(abs.href)}catch(err){}
  },true);
  document.addEventListener('submit',function(e){
    var f=e.target;if(!f||f.tagName!=='FORM')return;
    try{var abs=new URL(f.action||location.href,location.href);f.action=PROXY+encodeURIComponent(abs.href)}catch(err){}
  },true);
  try{window.parent.postMessage({type:'ms-ready',sessionId:${JSON.stringify(sessionId)}},\'*\')}catch(e){}
  var _lu=location.href;
  setInterval(function(){if(location.href!==_lu){_lu=location.href;try{window.parent.postMessage({type:'ms-nav',sessionId:${JSON.stringify(sessionId)},url:_lu},\'*\')}catch(e){}}},400);
})();
<\/script>`;

    body = body.includes('</head>') ? body.replace('</head>', script + '</head>') : script + body;

    body = body.replace(/(src|href|action)="(?!data:|#|javascript:|mailto:|tel:|\/api\/proxy)([^"]+)"/gi, (m, attr, u) => {
      if (/^https?:\/\//.test(u) || u.startsWith('//')) return `${attr}="${mkProxy(u)}"`;
      return m;
    });
    body = body.replace(/srcset="([^"]+)"/gi, (_m, ss) => {
      const r = ss.split(',').map((p: string) => {
        const parts = p.trim().split(/\s+/);
        return parts.length > 1 ? `${mkProxy(parts[0])} ${parts.slice(1).join(' ')}` : mkProxy(parts[0]);
      }).join(', ');
      return `srcset="${r}"`;
    });
  } else if (contentType.includes('text/css')) {
    body = body.replace(/url\(['"]?([^'")]+)['"]?\)/gi, (m, u) => {
      if (u.startsWith('data:') || u.startsWith('#')) return m;
      return `url("${mkProxy(u)}")`;
    });
  }
  return body;
}

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const { url, session, sname } = req.query;
  if (!url || typeof url !== 'string') {
    return res.status(400).send('<html><body style="font:14px monospace;background:#0d0d0f;color:#e8e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div>Missing url parameter</div></body></html>');
  }
  let targetUrl: URL;
  try { targetUrl = new URL(decodeURIComponent(url)); }
  catch { return res.status(400).send('Invalid URL'); }

  const sessionId = typeof session === 'string' ? session : `anon-${Date.now()}`;
  const sessionName = typeof sname === 'string' ? sname : sessionId;
  const isHttps = targetUrl.protocol === 'https:';
  const lib = isHttps ? https : http;

  const reqHeaders: Record<string, string> = {
    host: targetUrl.host,
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
    'accept-encoding': 'identity',
  };
  for (const [k, v] of Object.entries(req.headers)) {
    const lk = k.toLowerCase();
    if (!STRIP_REQ_HEADERS.has(lk) && typeof v === 'string') {
      if (['cache-control', 'if-modified-since', 'if-none-match', 'range'].includes(lk)) reqHeaders[lk] = v;
    }
  }
  const cookies = getSessionCookies(sessionId, targetUrl.hostname);
  if (cookies) reqHeaders['cookie'] = cookies;

  const options: https.RequestOptions = {
    hostname: targetUrl.hostname,
    port: targetUrl.port ? parseInt(targetUrl.port) : (isHttps ? 443 : 80),
    path: targetUrl.pathname + targetUrl.search,
    method: req.method || 'GET',
    headers: reqHeaders,
    timeout: 15000,
  };

  const proxyReq = lib.request(options, (proxyRes) => {
    const setCookies = proxyRes.headers['set-cookie'];
    if (setCookies?.length) setSessionCookies(sessionId, targetUrl.hostname, setCookies);

    const resHeaders: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(proxyRes.headers)) {
      if (!STRIP_RES_HEADERS.has(k.toLowerCase()) && k !== 'set-cookie' && v !== undefined)
        resHeaders[k] = v as string | string[];
    }

    const status = proxyRes.statusCode || 200;
    if ([301, 302, 303, 307, 308].includes(status)) {
      const loc = proxyRes.headers['location'];
      if (loc) {
        try { resHeaders['location'] = `/api/proxy?url=${encodeURIComponent(new URL(loc, targetUrl.href).href)}&session=${encodeURIComponent(sessionId)}&sname=${encodeURIComponent(sessionName)}`; }
        catch { resHeaders['location'] = loc; }
      }
      res.writeHead(status, resHeaders); res.end(); return;
    }

    const ct = proxyRes.headers['content-type'] || '';
    const isText = ct.includes('text/html') || ct.includes('text/css') || ct.includes('javascript');

    if (isText) {
      let body = '';
      proxyRes.on('data', (c: Buffer) => { body += c.toString('utf8'); });
      proxyRes.on('end', () => {
        const out = rewriteBody(body, ct, targetUrl, sessionId, sessionName);
        resHeaders['content-type'] = ct;
        resHeaders['content-length'] = Buffer.byteLength(out, 'utf8').toString();
        delete resHeaders['transfer-encoding'];
        res.writeHead(status, resHeaders);
        res.end(out);
      });
    } else {
      res.writeHead(status, resHeaders);
      proxyRes.pipe(res);
    }
  });

  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    if (!res.headersSent) res.status(504).send(`<html><body style="font:14px monospace;background:#0d0d0f;color:#e8e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:48px">⏱</div><div style="margin-top:12px">Request timed out</div><a href="${targetUrl.href}" target="_blank" style="color:#5b5bf6;display:block;margin-top:16px">Open directly ↗</a></div></body></html>`);
  });

  proxyReq.on('error', (err: Error) => {
    if (!res.headersSent) res.status(502).send(`<html><body style="font:14px monospace;background:#0d0d0f;color:#e8e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:48px">⚠</div><div style="margin-top:12px">Proxy error: ${err.message}</div><a href="${targetUrl.href}" target="_blank" style="color:#5b5bf6;display:block;margin-top:16px">Open directly ↗</a></div></body></html>`);
  });

  if (req.method !== 'GET' && req.method !== 'HEAD') { req.pipe(proxyReq); } else { proxyReq.end(); }
}
