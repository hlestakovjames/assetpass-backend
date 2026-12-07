import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { timingSafeEqual } from 'node:crypto';

const PORT = Number(process.env.PORT ?? 8080);
const API_KEY = process.env.FILE_SCANNER_API_KEY ?? '';
const CLAMD_HOST = process.env.CLAMD_HOST ?? 'clamav';
const CLAMD_PORT = Number(process.env.CLAMD_PORT ?? 3310);
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_CONCURRENT_SCANS = 2;
const CLAMD_TIMEOUT_MS = 60_000;
let activeScans = 0;

if (API_KEY.length < 32) throw new Error('FILE_SCANNER_API_KEY must contain at least 32 characters.');

function json(response, status, body) {
  const payload = Buffer.from(JSON.stringify(body));
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': String(payload.length), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  response.end(payload);
}
function authorized(request) {
  const header = request.headers.authorization ?? '';
  const supplied = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '');
  const expected = Buffer.from(API_KEY);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
async function readBoundedBody(request) {
  const declared = Number(request.headers['content-length'] ?? 0);
  if (!Number.isInteger(declared) || declared < 1 || declared > MAX_BYTES) throw Object.assign(new Error('Invalid file size.'), { statusCode: 413 });
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > MAX_BYTES) throw Object.assign(new Error('File exceeds scanner limit.'), { statusCode: 413 });
    chunks.push(chunk);
  }
  if (total !== declared) throw Object.assign(new Error('Incomplete file body.'), { statusCode: 400 });
  return Buffer.concat(chunks, total);
}
function clamdCommand(command, payload = null) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: CLAMD_HOST, port: CLAMD_PORT });
    const chunks = [];
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error); else resolve(Buffer.concat(chunks).toString('utf8').replace(/\0+$/, '').trim());
    };
    socket.setTimeout(CLAMD_TIMEOUT_MS, () => finish(new Error('ClamAV scan timed out.')));
    socket.on('error', error => finish(error));
    socket.on('data', chunk => { chunks.push(chunk); if (chunk.includes(0)) finish(null); });
    socket.on('connect', async () => {
      try {
        socket.write(Buffer.from(command + '\0', 'ascii'));
        if (payload) {
          const chunkSize = 64 * 1024;
          for (let offset = 0; offset < payload.length; offset += chunkSize) {
            const part = payload.subarray(offset, Math.min(offset + chunkSize, payload.length));
            const length = Buffer.alloc(4);
            length.writeUInt32BE(part.length);
            await new Promise((done, fail) => socket.write(length, error => error ? fail(error) : done()));
            await new Promise((done, fail) => socket.write(part, error => error ? fail(error) : done()));
          }
          socket.write(Buffer.alloc(4));
        }
      } catch (error) { finish(error); }
    });
  });
}
async function clamdVersion() {
  const version = await clamdCommand('zVERSION');
  if (!version.startsWith('ClamAV ')) throw new Error('Invalid ClamAV version response.');
  return version.slice(0, 120);
}
async function scan(payload) {
  const engineVersion = await clamdVersion();
  const result = await clamdCommand('zINSTREAM', payload);
  if (/:\s*OK$/i.test(result)) return { status: 'clean', engine: 'ClamAV', engineVersion, scannedAt: new Date().toISOString(), signature: null };
  const found = result.match(/:\s*(.+)\s+FOUND$/i);
  if (found) return { status: 'infected', engine: 'ClamAV', engineVersion, scannedAt: new Date().toISOString(), signature: found[1].slice(0, 200) };
  throw new Error('Indeterminate ClamAV result.');
}
const server = createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/health') {
    try { return json(response, 200, { status: 'ok', engine: 'ClamAV', engineVersion: await clamdVersion() }); }
    catch { return json(response, 503, { status: 'unavailable' }); }
  }
  if (request.method !== 'POST' || request.url !== '/v1/scan') return json(response, 404, { error: 'Not found.' });
  if (!authorized(request)) return json(response, 401, { error: 'Unauthorized.' });
  if (activeScans >= MAX_CONCURRENT_SCANS) return json(response, 503, { error: 'Scanner capacity is temporarily unavailable.' });
  activeScans += 1;
  try { return json(response, 200, await scan(await readBoundedBody(request))); }
  catch (error) { return json(response, error?.statusCode ?? 503, { error: 'The scanner could not complete this file scan.' }); }
  finally { activeScans -= 1; }
});
server.listen(PORT, '0.0.0.0');
