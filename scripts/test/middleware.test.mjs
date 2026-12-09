import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequest } from '../../functions/_middleware.js';

const pedir = (headers = {}) => new Request('https://tu-panel.pages.dev/', { headers });
const basic = (u, c) => ({ Authorization: `Basic ${btoa(`${u}:${c}`)}` });
const next = async () => new Response('panel', { headers: { 'cache-control': 'public, max-age=60' } });
const env = { PANEL_USUARIO: 'usuario-prueba', PANEL_CLAVE: 'clave-de-prueba' };

test('sin credenciales configuradas en Pages, nadie entra', async () => {
  assert.equal((await onRequest({ request: pedir(basic('a', 'b')), env: {}, next })).status, 403);
});

test('sin usuario y contraseña pide login (401 + WWW-Authenticate)', async () => {
  const r = await onRequest({ request: pedir(), env, next });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('WWW-Authenticate'), /^Basic/);
});

test('con datos incorrectos no entra; con los correctos sí y sin caché compartida', async () => {
  assert.equal((await onRequest({ request: pedir(basic('usuario-prueba', 'otra')), env, next })).status, 401);
  assert.equal((await onRequest({ request: pedir({ 'Cf-Access-Jwt-Assertion': 'falso' }), env, next })).status, 401);
  const ok = await onRequest({ request: pedir(basic('usuario-prueba', 'clave-de-prueba')), env, next });
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), 'panel');
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
});

test('tildes, ñ y espacios de más en el secreto no impiden entrar', async () => {
  const env2 = { PANEL_USUARIO: ' Iñaki ', PANEL_CLAVE: 'contraseña-ÁÉÍ \n' };
  const utf8 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  const ok = await onRequest({ request: pedir({ Authorization: `Basic ${utf8('Iñaki:contraseña-ÁÉÍ')}` }), env: env2, next });
  assert.equal(ok.status, 200);
  const mal = await onRequest({ request: pedir({ Authorization: `Basic ${utf8('Iñaki:contrasena-AEI')}` }), env: env2, next });
  assert.equal(mal.status, 401);
});
