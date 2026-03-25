import type { NextApiRequest, NextApiResponse } from 'next';
import http from 'http';
import https from 'https';

export const config = { api: { responseLimit: false, bodyParser: false } };

const STRIP = new Set([
  'x-frame-options','content-security-policy','content-security-policy-report-only',
  'strict-transport-security','permissions-policy','cross-origin-opener-policy',
  'cross-origin-embedder-policy','cross-origin-resource-policy',
]);

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const raw = req.query.url as string;
  if (!raw) return res.status(400).send('Missing url');

  let target: URL;
  try { target = new URL(decodeURIComponent(raw)); }
  catch { return res.status(400).send('Bad url'); }

  const lib = target.protocol === 'https:' ? https : http;

  const proxyReq = lib.request({
    hostname: target.hostname,
    port: target.port || (target.protocol === 'https:' ? 443 : 80),
    path: target.pathname + target.search,
    method: req.method || 'GET',
    headers: {
      host: target.host,
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
      'accept-encoding': 'identity',
    },
    timeout: 15000,
  }, (proxyRes) => {
    const headers: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(proxyRes.headers)) {
      if (!STRIP.has(k.toLowerCase()) && k !== 'set-cookie' && v) {
        headers[k] = v as string;
      }
    }

    const status = proxyRes.statusCode ?? 200;

    // Rewrite redirects through proxy
    if ([301,302,303,307,308].includes(status) && proxyRes.headers.location) {
      try {
        const loc = new URL(proxyRes.headers.location, target.href);
        headers['location'] = `/api/proxy?url=${encodeURIComponent(loc.href)}`;
      } catch { headers['location'] = proxyRes.headers.location!; }
      res.writeHead(status, headers);
      return res.end();
    }

    const ct = proxyRes.headers['content-type'] || '';
    if (ct.includes('text/html')) {
      let body = '';
      proxyRes.on('data', (c: Buffer) => body += c.toString());
      proxyRes.on('end', () => {
        // Inject base tag + nav interceptor so links stay in same frame
        const base = `<base href="${target.href}">`;
        const script = `<script>
(function(){
  document.addEventListener('click',function(e){
    var a=e.target&&e.target.closest?e.target.closest('a'):null;
    if(!a)return;
    var h=a.getAttribute('href');
    if(!h||/^(#|javascript:|mailto:|tel:)/.test(h))return;
    if(a.target&&a.target!=='_self'&&a.target!=='_top')return;
    try{
      var abs=new URL(h,location.href);
      e.preventDefault();
      location.href='/api/proxy?url='+encodeURIComponent(abs.href);
    }catch(err){}
  },true);
  document.addEventListener('submit',function(e){
    var f=e.target;if(!f||f.tagName!=='FORM')return;
    try{
      var abs=new URL(f.action||location.href,location.href);
      f.action='/api/proxy?url='+encodeURIComponent(abs.href);
    }catch(err){}
  },true);
  // Tell parent our current URL
  function notifyUrl(){
    try{window.parent.postMessage({type:'PROXY_URL',url:document.URL},'*');}catch(e){}
  }
  notifyUrl();
  var _push=history.pushState,_rep=history.replaceState;
  history.pushState=function(){_push.apply(this,arguments);notifyUrl();};
  history.replaceState=function(){_rep.apply(this,arguments);notifyUrl();};
  window.addEventListener('popstate',notifyUrl);
})();
<\/script>`;
        body = body.replace(/<head([^>]*)>/i, `<head$1>${base}${script}`);
        headers['content-type'] = ct;
        headers['content-length'] = String(Buffer.byteLength(body));
        delete headers['transfer-encoding'];
        res.writeHead(status, headers);
        res.end(body);
      });
    } else {
      res.writeHead(status, headers);
      proxyRes.pipe(res);
    }
  });

  proxyReq.on('error', () => {
    if (!res.headersSent) res.status(502).send('Proxy error');
  });
  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    if (!res.headersSent) res.status(504).send('Timeout');
  });
  proxyReq.end();
}
