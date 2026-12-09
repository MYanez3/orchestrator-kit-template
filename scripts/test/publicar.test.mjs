import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { publicarUnaVez, hashEstado, leerPublicarCadaS, vigilarPublicacion } from '../publicar.mjs';

const DIA = '2026-10-04';
const cred = { account_id: 'cuenta-prueba', namespace_id: 'namespace-prueba', token: 'token-falso-solo-test' };
const estado = () => ({ version: 1, generado: 'ahora', proyectos: [{ estado: { generado: 'ahora', tareas: [] } }] });
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orq-publicar-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'cloudflare.json'), JSON.stringify(cred));
  const contador = path.join(dir, 'publicar.json');
  const calls = [], logs = [];
  const opts = {
    root: dir, orqDir: dir, construir: estado, ahora: () => new Date(`${DIA}T12:00:00Z`), log: (s) => logs.push(s),
    fetchFn: async (...args) => { calls.push(args); return Response.json({ success: true }); },
  };
  return { dir, contador, calls, logs, opts };
}

test('PUT solo al cambiar datos: ignora generado anidado y orden de claves', async (t) => {
  const f = fixture(t);
  assert.equal((await publicarUnaVez(f.opts)).estado, 'publicado');
  const [url, req] = f.calls[0];
  assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/cuenta-prueba/storage/kv/namespaces/namespace-prueba/values/estado-global');
  assert.equal(req.method, 'PUT');
  assert.equal(req.headers.Authorization, `Bearer ${cred.token}`);
  assert.deepEqual(JSON.parse(req.body), estado());
  assert.equal(req.redirect, 'error');
  const cambiadoReloj = () => ({ proyectos: [{ estado: { tareas: [], generado: 'después' } }], generado: 'después', version: 1 });
  assert.equal(hashEstado(estado()), hashEstado(cambiadoReloj()));
  assert.equal((await publicarUnaVez({ ...f.opts, construir: cambiadoReloj })).estado, 'sin-cambios');
  assert.equal(f.calls.length, 1);
  assert.equal((await publicarUnaVez({ ...f.opts, construir: () => ({ ...estado(), version: 2 }) })).estado, 'publicado');
  assert.equal(JSON.parse(fs.readFileSync(f.contador)).escrituras, 2);
  assert.ok(!f.logs.join('').includes(cred.token));
});

test('permite intento 450, bloquea 451 y reinicia por día UTC preservando hash', async (t) => {
  const f = fixture(t);
  fs.writeFileSync(f.contador, JSON.stringify({ dia: DIA, escrituras: 449 }));
  assert.equal((await publicarUnaVez(f.opts)).estado, 'publicado');
  const opts = { ...f.opts, construir: () => ({ version: 2 }) };
  assert.equal((await publicarUnaVez(opts)).estado, 'tope');
  assert.equal(f.calls.length, 1);
  assert.equal((await publicarUnaVez({ ...opts, ahora: () => new Date('2026-10-05T00:00:00Z') })).estado, 'publicado');
  assert.equal(JSON.parse(fs.readFileSync(f.contador)).escrituras, 1);
  assert.equal((await publicarUnaVez({ ...opts, ahora: () => new Date('2026-10-06T00:00:00Z') })).estado, 'sin-cambios');
});

test('--seco no hace fetch, no crea ni cambia archivos y desactiva caché de tokens', async (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.dir);
  const construir = (root, deps) => { assert.equal(deps.tokensOpts.cache, false); return estado(); };
  assert.equal((await publicarUnaVez({ ...f.opts, seco: true, construir })).estado, 'seco');
  assert.deepEqual(fs.readdirSync(f.dir), before);
  fs.writeFileSync(f.contador, JSON.stringify({ dia: DIA, escrituras: 3 }));
  const text = fs.readFileSync(f.contador, 'utf8');
  await publicarUnaVez({ ...f.opts, seco: true, construir });
  assert.equal(fs.readFileSync(f.contador, 'utf8'), text);
  assert.equal(f.calls.length, 0);
});

test('faltan credenciales: avisa sin error; JSON roto nunca filtra su contenido', async (t) => {
  const f = fixture(t);
  fs.rmSync(path.join(f.dir, 'cloudflare.json'));
  assert.equal((await publicarUnaVez(f.opts)).estado, 'sin-credenciales');
  fs.writeFileSync(path.join(f.dir, 'cloudflare.json'), cred.token);
  assert.equal((await publicarUnaVez(f.opts)).estado, 'sin-credenciales');
  assert.ok(!f.logs.join('').includes(cred.token));
  assert.equal(f.calls.length, 0);
});

test('error remoto y timeout reservan intento y no guardan hash ni filtran errores', async (t) => {
  const f = fixture(t);
  for (const fetchFn of [
    async () => { throw new Error(cred.token); },
    async () => new Response(cred.token, { status: 403 }),
    async () => Response.json({ success: false, errors: [cred.token] }),
  ]) assert.equal((await publicarUnaVez({ ...f.opts, fetchFn })).estado, 'error');
  const data = JSON.parse(fs.readFileSync(f.contador));
  assert.equal(data.escrituras, 3);
  assert.equal(data.hash, null);
  assert.ok(!f.logs.join('').includes(cred.token));
  assert.equal((await publicarUnaVez(f.opts)).estado, 'publicado');
});

test('contador corrupto falla cerrado y bloqueo evita publicadores concurrentes', async (t) => {
  const f = fixture(t);
  fs.writeFileSync(f.contador, '{');
  assert.equal((await publicarUnaVez(f.opts)).estado, 'error');
  assert.equal(f.calls.length, 0);
  fs.rmSync(f.contador);
  let resolver;
  const primera = publicarUnaVez({ ...f.opts, fetchFn: () => new Promise((resolve) => { resolver = resolve; }) });
  assert.equal((await publicarUnaVez(f.opts)).estado, 'ocupado');
  resolver(Response.json({ success: true }));
  assert.equal((await primera).estado, 'publicado');
  assert.ok(!fs.existsSync(`${f.contador}.lock`));
});

test('cambiar namespace fuerza publicación aunque el estado sea igual', async (t) => {
  const f = fixture(t);
  await publicarUnaVez(f.opts);
  fs.writeFileSync(path.join(f.dir, 'cloudflare.json'), JSON.stringify({ ...cred, namespace_id: 'otro' }));
  assert.equal((await publicarUnaVez(f.opts)).estado, 'publicado');
  assert.equal(f.calls.length, 2);
});

test('watch publica de inmediato y programa según configuración, default 180', async (t) => {
  const f = fixture(t);
  assert.equal(leerPublicarCadaS(f.dir), 180);
  fs.mkdirSync(path.join(f.dir, 'config'));
  const file = path.join(f.dir, 'config', 'despacho.yaml');
  fs.writeFileSync(file, 'publicar_cada_s: 23\n');
  const events = [];
  const id = await vigilarPublicacion({ root: f.dir, publicar: async () => events.push('publicar'), programar: (fn, ms) => { events.push(ms); return 7; } });
  assert.equal(id, 7);
  assert.deepEqual(events, ['publicar', 23000]);
  for (const value of ['0', '-1', 'mal']) {
    fs.writeFileSync(file, `publicar_cada_s: ${value}\n`);
    assert.equal(leerPublicarCadaS(f.dir), 180);
  }
});

function grafos(f) {
  fs.mkdirSync(path.join(f.dir, 'config'), { recursive: true });
  fs.writeFileSync(path.join(f.dir, 'config', 'proyectos.yaml'), 'proyectos:\n  - id: kit\n    nombre: Kit\n    ruta: .\n  - id: otro\n    nombre: Otro\n    ruta: otro\n');
  for (const ruta of ['.', 'otro']) {
    fs.mkdirSync(path.join(f.dir, ruta, 'graphify-out'), { recursive: true });
    fs.writeFileSync(path.join(f.dir, ruta, 'graphify-out', 'graph.html'), '<head></head><body>https://example.test/grafo</body>');
  }
  return path.join(f.dir, 'graphify-out', 'graph.html');
}

test('grafos: hash por proyecto, estilo mobile, cambio sin cambio del JSON y destino nuevo', async (t) => {
  const f = fixture(t);
  const html = grafos(f);
  await publicarUnaVez(f.opts);
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls[1][0].endsWith('/grafo%3Akit'));
  assert.match(f.calls[1][1].body, /id="orq-mobile"/);
  assert.equal((await publicarUnaVez(f.opts)).estado, 'sin-cambios');
  fs.appendFileSync(html, '<p>cambio</p>');
  await publicarUnaVez(f.opts);
  assert.equal(f.calls.length, 4);
  assert.ok(f.calls[3][0].endsWith('/grafo%3Akit'));
  const data = JSON.parse(fs.readFileSync(f.contador));
  assert.equal(data.escrituras, 4);
  assert.ok(data.grafos.kit.hash);
  fs.writeFileSync(path.join(f.dir, 'cloudflare.json'), JSON.stringify({ ...cred, namespace_id: 'otro' }));
  await publicarUnaVez(f.opts);
  assert.equal(f.calls.length, 7);
});

test('grafos: auditoría falla sin subir ni cortar otros proyectos', async (t) => {
  const f = fixture(t);
  const html = grafos(f);
  for (const malo of ['/home/persona/grafo', '/private/datos', String.raw`C:\datos\graph.html`]) {
    fs.writeFileSync(html, malo);
    await publicarUnaVez(f.opts);
  }
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls[1][0].endsWith('/grafo%3Aotro'));
  assert.ok(f.logs.some((s) => s.includes('no pasó la auditoría')));
  assert.equal(JSON.parse(fs.readFileSync(f.contador)).grafos.kit, undefined);
});

test('grafos comparten tope, seco no guarda hashes y un PUT fallido se reintenta', async (t) => {
  const f = fixture(t);
  grafos(f);
  await publicarUnaVez({ ...f.opts, seco: true });
  assert.equal(f.calls.length, 0);
  assert.ok(!fs.existsSync(f.contador));
  fs.writeFileSync(f.contador, JSON.stringify({ dia: DIA, escrituras: 449 }));
  assert.equal((await publicarUnaVez(f.opts)).estado, 'tope');
  assert.equal(f.calls.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(f.contador)).escrituras, 450);
  const opts = { ...f.opts, ahora: () => new Date('2026-10-05T12:00:00Z') };
  assert.equal((await publicarUnaVez({ ...opts, fetchFn: async () => { throw new Error(cred.token); } })).estado, 'error');
  assert.equal(JSON.parse(fs.readFileSync(f.contador)).grafos, undefined);
  await publicarUnaVez(opts);
  assert.equal(f.calls.length, 3);
  assert.equal(JSON.parse(fs.readFileSync(f.contador)).escrituras, 4);
  assert.ok(!f.logs.join('').includes(cred.token));
});
