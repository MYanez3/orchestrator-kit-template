import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { onRequestGet } from '../../functions/api/estado.js';
import { onRequest } from '../../functions/_middleware.js';
import { crearServidor } from '../serve.mjs';

test('Pages: devuelve KV con 200 o 404, siempre JSON privado sin caché', async () => {
  for (const env of [{}, { ESTADO: { get: async () => null } }, { ESTADO: { get: async (key) => { assert.equal(key, 'estado-global'); return '{"version":1}'; } } }]) {
    const res = await onRequestGet({ env });
    assert.equal(res.status, env.ESTADO && await env.ESTADO.get('estado-global') != null ? 200 : 404);
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.ok(await res.json());
  }
});

test('Pages: el middleware exige clave antes de acceder a KV', async () => {
  let lecturas = 0;
  const env = { PANEL_USUARIO: 'prueba', PANEL_CLAVE: 'clave', ESTADO: { get: async () => { lecturas++; return '{}'; } } };
  const next = () => onRequestGet({ env });
  assert.equal((await onRequest({ env, next, request: new Request('https://panel.test/api/estado') })).status, 401);
  assert.equal(lecturas, 0);
  const request = new Request('https://panel.test/api/estado', { headers: { Authorization: `Basic ${btoa('prueba:clave')}` } });
  assert.equal((await onRequest({ env, next, request })).status, 200);
  assert.equal(lecturas, 1);
});

// HTTP sólo en loopback: no accede a Cloudflare ni a ningún servicio externo.
function pedir(server, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/estado', method }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(body) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('local: arma JSON en cada GET, responde 405 y oculta errores internos', async (t) => {
  let n = 0;
  const server = crearServidor({ root: '/fixture', construir: (root) => {
    assert.equal(root, '/fixture');
    n++;
    if (n === 3) throw new Error('detalle interno');
    return { version: 1, n };
  } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  assert.equal((await pedir(server)).body.n, 1);
  const res = await pedir(server);
  assert.equal(res.body.n, 2);
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'private, no-store');
  assert.match(res.headers['content-type'], /application\/json/);
  assert.equal((await pedir(server, 'POST')).status, 405);
  const error = await pedir(server);
  assert.equal(error.status, 500);
  assert.ok(!JSON.stringify(error.body).includes('detalle interno'));
});
