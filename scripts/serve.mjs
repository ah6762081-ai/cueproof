import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/ui.css', ['ui.css', 'text/css']],
  ['/ui.mjs', ['ui.mjs', 'text/javascript']],
  ['/src/core.mjs', ['src/core.mjs', 'text/javascript']]
]);
const server = createServer(async (req, res) => {
  const entry = files.get(req.url);
  if (!entry || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(new URL('../' + entry[0], import.meta.url));
    res.writeHead(200, { 'Content-Type': entry[1] + '; charset=utf-8',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(500).end();
  }
});
server.listen(4173, '127.0.0.1', () => console.log('CueProof   http://127.0.0.1:4173/'));
