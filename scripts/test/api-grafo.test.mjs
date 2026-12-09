import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { test } from 'node:test';
import { onRequestGet } from '../../functions/api/grafo/[id].js';
import { onRequest } from '../../functions/_middleware.js';
import { crearServidor } from '../serve.mjs';

test('Pages: HTML 200, 404 sin binding o valor e id inválido sin leer KV', async () => {
  let lecturas = 0;
  const env = { ESTADO: { get: async (key) => {
    lecturas++;
    assert.equal(key, 'grafo:kit');
    return '<head></head>';
  } } };
  const ok = await onRequestGet({ env, params: { id: 'kit' } });
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '<head></head>');
  for (const id of ['../kit', 'KIT', 'kit/otro', '', undefined, ['kit']]) {
    assert.equal((await onRequestGet({ env, params: { id } })).status, 404);
  }
  assert.equal(lecturas, 1);
  for (const faltante of [{}, { ESTADO: { get: async () => null } }]) {
    const res = await onRequestGet({ env: faltante, params: { id: 'kit' } });
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
  }
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
});

test('Pages: middleware protege el HTML antes de leer KV', async () => {
  let lecturas = 0;
  const env = { PANEL_USUARIO: 'prueba', PANEL_CLAVE: 'clave', ESTADO: { get: async () => { lecturas++; return '<head></head>'; } } };
  const res = await onRequest({ env, request: new Request('https://panel.test/api/grafo/kit'), next: () => onRequestGet({ env, params: { id: 'kit' } }) });
  assert.equal(res.status, 401);
  assert.equal(lecturas, 0);
});

function pedir(server, ruta, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: ruta, method }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('local: grafo de cada proyecto con estilo mobile, 404 y 405', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orq-grafo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'config'));
  fs.writeFileSync(path.join(root, 'config', 'proyectos.yaml'), 'proyectos:\n  - id: kit\n    nombre: Kit\n    ruta: .\n  - id: otro\n    nombre: Otro\n    ruta: otro\n');
  for (const ruta of ['.', 'otro']) {
    fs.mkdirSync(path.join(root, ruta, 'graphify-out'), { recursive: true });
    fs.writeFileSync(path.join(root, ruta, 'graphify-out', 'graph.html'), `<head></head><body>${ruta}</body>`);
  }
  const server = crearServidor({ root });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  for (const [id, ruta] of [['kit', '.'], ['otro', 'otro']]) {
    const res = await pedir(server, `/api/grafo/${id}`);
    assert.equal(res.status, 200);
    assert.match(res.body, /id="orq-mobile"/);
    assert.ok(res.body.includes(`<body>${ruta}</body>`));
    assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(res.headers['cache-control'], 'private, no-store');
  }
  for (const id of ['faltante', 'KIT', 'kit%2Fotra']) assert.equal((await pedir(server, `/api/grafo/${id}`)).status, 404);
  fs.rmSync(path.join(root, 'otro', 'graphify-out', 'graph.html'));
  assert.equal((await pedir(server, '/api/grafo/otro')).status, 404);
  assert.equal((await pedir(server, '/api/grafo/kit', 'POST')).status, 405);
});
