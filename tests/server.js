// Serves docs/ under /offline-utils/, the same shape of address as GitHub Pages.
// Given a city, it also stands in for the map server, so tests need no internet.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../docs/', import.meta.url)), HOME = '/offline-utils/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

// state.up = false cuts every connection, as if there were no internet.
export async function serve(port, cityTile) {
  const state = { up: true, tiles: 0, tilesAllowed: Infinity };
  const server = createServer(async (req, res) => {
    if (!state.up) return req.socket.destroy();
    const url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    try {
      if (cityTile && url === '/planet') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ tiles: [`${state.address}/planet/{z}/{x}/{y}.pbf`] }));
      const tile = cityTile && url.match(/^\/planet\/(\d+)\/(\d+)\/(\d+)\.pbf$/);
      if (tile) return ++state.tiles > state.tilesAllowed ? req.socket.destroy() : res.writeHead(200).end(cityTile(...tile.slice(1).map(Number)));
      if (!url.startsWith(HOME)) throw new Error('outside');
      const file = path.join(ROOT, path.normalize('/' + url.slice(HOME.length)), url.endsWith('/') ? 'index.html' : '');
      let body = await readFile(file);
      if (cityTile && file.endsWith('.js')) body = body.toString().replaceAll('https://tiles.openfreemap.org/planet', `${state.address}/planet`);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
  await new Promise((ok) => server.listen(port, 'localhost', ok));
  state.address = `http://localhost:${server.address().port}`;
  state.close = () => { server.closeAllConnections(); server.close(); };
  state.cut = () => { state.up = false; server.closeAllConnections(); };
  return state;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { address } = await serve(Number(process.env.PORT) || 4174);
  console.log(address + HOME);
}
