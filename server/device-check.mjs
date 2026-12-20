import { randomUUID } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const key = randomUUID();
const reportFile = fileURLToPath(new URL('../device-check-result.json', import.meta.url));
const checks = ['home','reference','matching','scan','tone','storage','secure','camera','share'];
export async function deviceCheck(req, res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method === 'GET') {
    res.setHeader('X-FrameCue-Page','device-check');
    if (/iPhone/i.test(req.headers['user-agent']||'')) console.log('已收到 iPhone 打开自检页的请求。');
    const html = await readFile(new URL('./device-check.html', import.meta.url), 'utf8');
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(html.replace('SESSION_KEY',key));
    return;
  }
  if (req.method !== 'POST' || req.headers['x-framecue-session'] !== key ||
      req.headers.origin !== (req.socket.encrypted ? 'https://' : 'http://') + req.headers.host) {
    res.writeHead(403).end(); return;
  }
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) { res.writeHead(413).end(); return; }
  }
  let data;
  try { data = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
  if (!data || !['sample','picker'].includes(data.source) || typeof data.iPhone !== 'boolean' ||
      !Array.isArray(data.viewport) || data.viewport.length !== 2 ||
      !data.viewport.every(n=>Number.isInteger(n) && n>0 && n<20000) ||
      !checks.every(k=>typeof data.checks?.[k] === 'boolean')) {
    res.writeHead(400).end(); return;
  }
  const record = { time:new Date().toISOString(), iPhone:data.iPhone, source:data.source, viewport:data.viewport,
    checks:Object.fromEntries(checks.map(k=>[k,data.checks[k]])) };
  const tmp = reportFile + '.' + randomUUID() + '.tmp';
  await writeFile(tmp,JSON.stringify(record,null,2));
  await rename(tmp,reportFile);
  console.log('Device check',JSON.stringify(record));
  res.writeHead(204).end();
}
