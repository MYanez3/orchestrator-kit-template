// T-032: scripts/recorrer.mjs (evidencia visual de una URL) y scripts/lib/navegador.mjs (qué navegador usa).
// Los tests de entrada y de elección de navegador no abren ninguno. Los que lo necesitan levantan un servidor local
// (127.0.0.1, sin red externa) y se saltean, diciendo por qué, si no hay Playwright, navegador o si corre un agente.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { carpetaMsPlaywright, cargarPlaywright, chromiumLocal, lanzarNavegador } from '../lib/navegador.mjs';
import { cargarPreparar, hostEsLocal, recorrer, validarEntrada } from '../recorrer.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const RECORRER = path.join(KIT, 'scripts', 'recorrer.mjs');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const borrar = (d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

// ---------- validación de la entrada (sin navegador) ----------

describe('recorrer: validarEntrada', () => {
  const root = path.join(os.tmpdir(), 'okit-recorrer-raiz');
  const ahora = new Date(2026, 9, 24, 14, 5);

  test('acepta http y https', () => {
    assert.equal(validarEntrada({ url: 'http://127.0.0.1:8080/x', root, ahora }).url, 'http://127.0.0.1:8080/x');
    assert.equal(validarEntrada({ url: 'https://ejemplo.com', root, ahora }).url, 'https://ejemplo.com/');
  });

  test('rechaza file:, data:, javascript: y lo que no es una URL', () => {
    for (const u of ['file:///etc/passwd', 'data:text/html,<p>hola</p>', 'javascript:alert(1)', 'ftp://x.com/a', 'no es una url', '']) {
      assert.throws(() => validarEntrada({ url: u, root, ahora }), /http|URL/i, u);
    }
  });

  test('rechaza una URL con usuario y contraseña', () => {
    assert.throws(() => validarEntrada({ url: 'https://yo:clave@ejemplo.com/', root, ahora }), /usuario|contraseña|credenciales/i);
  });

  test('la salida por defecto es docs/auditoria/capturas/<host>-<AAAAMMDD-HHMM>', () => {
    const r = validarEntrada({ url: 'http://127.0.0.1:8080/x', root, ahora });
    assert.equal(r.salida, path.join(root, 'docs', 'auditoria', 'capturas', '127.0.0.1-8080-20261024-1405'));
    const s = validarEntrada({ url: 'https://www.ejemplo.com/a', root, ahora });
    assert.equal(path.basename(s.salida), 'www.ejemplo.com-20261024-1405');
  });

  test('rechaza una salida que cae dentro de private/ o seguro/ (también con ..)', () => {
    for (const s of ['private/capturas', 'seguro', path.join(root, 'private', 'x'), 'docs/../private/y', 'SEGURO/z']) {
      assert.throws(() => validarEntrada({ url: 'http://127.0.0.1:1', salida: s, root, ahora }), /private|seguro/i, s);
    }
    assert.doesNotThrow(() => validarEntrada({ url: 'http://127.0.0.1:1', salida: 'docs/privado-no/x', root, ahora }));
  });

  test('una salida relativa se resuelve contra la raíz', () => {
    assert.equal(validarEntrada({ url: 'http://127.0.0.1:1', salida: 'out/c', root, ahora }).salida, path.join(root, 'out', 'c'));
  });
});

describe('recorrer: CLI', () => {
  const correr = (...args) => spawnSync(process.execPath, [RECORRER, ...args], { cwd: KIT, encoding: 'utf8', timeout: 60_000 });

  test('rechaza file:// con código distinto de 0 y un mensaje claro', () => {
    const r = correr('--url', 'file:///C:/Windows/win.ini');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /http/i);
  });

  test('rechaza una salida dentro de private/', () => {
    const r = correr('--url', 'http://127.0.0.1:9', '--salida', 'private/capturas');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /private/i);
  });

  test('sin --url dice cómo se usa', () => {
    const r = correr();
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /--url/);
  });
});

// ---------- --preparar: validaciones previas (sin navegador) ----------

describe('recorrer: --preparar, validaciones antes de lanzar el navegador', () => {
  const dir = tmp('okit-preparar-');
  const raiz = path.join(dir, 'raiz');
  after(() => borrar(dir));
  const escribir = (ruta, texto) => {
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, texto);
    return ruta;
  };
  const bueno = escribir(path.join(dir, 'bueno.mjs'), 'export async function preparar(browser, opts) { return browser.newContext(opts); }\n');
  const LOCAL = 'http://127.0.0.1:9/';

  test('hostEsLocal: solo localhost, 127.0.0.1 y [::1]', () => {
    for (const u of ['http://localhost:3000/', 'http://127.0.0.1:8080/x', 'http://[::1]:5173/', 'https://LOCALHOST/']) assert.equal(hostEsLocal(u), true, u);
    for (const u of ['https://example.com/', 'http://0.0.0.0:3000/', 'http://app.localhost:3000/', 'http://192.168.1.5:3000/', 'http://10.0.0.2/', 'http://127.0.0.2/', 'http://localhost.example.com/', 'http://[::ffff:127.0.0.1]/']) {
      assert.equal(hostEsLocal(u), false, u);
    }
  });

  test('con una URL no local frena antes de lanzar el navegador, con un error claro', async () => {
    for (const u of ['https://example.com/', 'http://0.0.0.0:3000/', 'http://app.localhost:3000/', 'http://192.168.1.5:3000/']) {
      await assert.rejects(recorrer({ url: u, salida: path.join(dir, 'cap'), preparar: bueno, root: raiz }), /--preparar solo se permite con URLs locales \(localhost, 127\.0\.0\.1, \[::1\]\)/, u);
    }
    assert.ok(!fs.existsSync(path.join(dir, 'cap')), 'no debe crear la carpeta de salida');
  });

  test('frena si el módulo no existe', async () => {
    await assert.rejects(recorrer({ url: LOCAL, salida: path.join(dir, 'cap'), preparar: path.join(dir, 'no-existe.mjs'), root: raiz }), /no existe/);
  });

  test('frena si el módulo está dentro de private/ o seguro/ de la raíz', async () => {
    for (const d of ['private', 'seguro', 'PRIVATE']) {
      const m = escribir(path.join(raiz, d, 'sesion.mjs'), 'export function preparar() {}\n');
      await assert.rejects(cargarPreparar({ preparar: m, url: LOCAL, root: raiz }), /private|seguro/i, d);
    }
    assert.equal(typeof (await cargarPreparar({ preparar: escribir(path.join(raiz, 'tests', 'sesion.mjs'), 'export function preparar() {}\n'), url: LOCAL, root: raiz })).fn, 'function');
  });

  test('una ruta relativa se resuelve contra el cwd', async () => {
    const rel = path.relative(process.cwd(), bueno);
    assert.equal(typeof (await cargarPreparar({ preparar: rel, url: LOCAL, root: raiz })).fn, 'function');
  });

  test('frena si el módulo no exporta una función preparar', async () => {
    const sin = escribir(path.join(dir, 'sin.mjs'), 'export const otra = 1;\n');
    const noFn = escribir(path.join(dir, 'nofn.mjs'), 'export const preparar = 5;\n');
    for (const m of [sin, noFn]) await assert.rejects(cargarPreparar({ preparar: m, url: LOCAL, root: raiz }), /preparar/, m);
  });

  test('frena si el módulo no se puede importar', async () => {
    const roto = escribir(path.join(dir, 'roto.mjs'), 'export const x = ;\n');
    await assert.rejects(cargarPreparar({ preparar: roto, url: LOCAL, root: raiz }), /no se pudo cargar/);
  });

  test('CLI: --preparar con una URL no local sale con código distinto de 0 y no abre nada', () => {
    const r = spawnSync(process.execPath, [RECORRER, '--url', 'https://example.com/', '--preparar', bueno], { cwd: KIT, encoding: 'utf8', timeout: 60_000 });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /locales/);
    assert.match(r.stderr, /localhost/);
  });

  test('CLI: --preparar sin ruta dice cómo se usa', () => {
    const r = spawnSync(process.execPath, [RECORRER, '--url', LOCAL, '--preparar'], { cwd: KIT, encoding: 'utf8', timeout: 60_000 });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /--preparar/);
  });
});

// ---------- elección del navegador (sin navegador real) ----------

describe('navegador: carpeta de ms-playwright', () => {
  const home = path.join(path.sep, 'casa', 'ana');
  test('PLAYWRIGHT_BROWSERS_PATH manda', () => {
    assert.equal(carpetaMsPlaywright({ env: { PLAYWRIGHT_BROWSERS_PATH: '/x/pw' }, plataforma: 'linux', home }), path.resolve('/x/pw'));
  });
  test('Windows: %LOCALAPPDATA%\\ms-playwright', () => {
    assert.equal(carpetaMsPlaywright({ env: { LOCALAPPDATA: 'C:\\Users\\ana\\AppData\\Local' }, plataforma: 'win32', home }), path.join('C:\\Users\\ana\\AppData\\Local', 'ms-playwright'));
  });
  test('macOS y Linux', () => {
    assert.equal(carpetaMsPlaywright({ env: {}, plataforma: 'darwin', home }), path.join(home, 'Library', 'Caches', 'ms-playwright'));
    assert.equal(carpetaMsPlaywright({ env: {}, plataforma: 'linux', home }), path.join(home, '.cache', 'ms-playwright'));
  });
});

describe('navegador: chromiumLocal', () => {
  const base = tmp('okit-pw-base-');
  after(() => borrar(base));
  const exe = (v, dir, nombre) => {
    const f = path.join(base, `chromium-${v}`, dir, nombre);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '');
    return f;
  };

  test('sin carpeta o sin chromium-*: null', () => {
    assert.equal(chromiumLocal({ base: path.join(base, 'no-existe'), plataforma: 'win32' }), null);
    assert.equal(chromiumLocal({ base, plataforma: 'win32' }), null);
  });

  test('elige el chromium-N más nuevo que tenga ejecutable (numérico, no alfabético)', () => {
    exe(999, 'chrome-win64', 'chrome.exe');
    const nuevo = exe(1228, 'chrome-win64', 'chrome.exe');
    fs.mkdirSync(path.join(base, 'chromium-1300')); // bajada a medias: sin ejecutable
    fs.mkdirSync(path.join(base, 'chromium_headless_shell-9999'));
    assert.equal(chromiumLocal({ base, plataforma: 'win32' }), nuevo);
  });

  test('Linux: chrome-linux*/chrome', () => {
    const linux = exe(1243, 'chrome-linux64', 'chrome');
    assert.equal(chromiumLocal({ base, plataforma: 'linux' }), linux);
  });
});

describe('navegador: lanzarNavegador', () => {
  const base = tmp('okit-pw-lanzar-');
  after(() => borrar(base));
  const falso = (reglas) => ({
    llamadas: [],
    async launch(opts) {
      this.llamadas.push(opts);
      const r = reglas(opts);
      if (r instanceof Error) throw r;
      return r;
    },
  });

  test('prueba primero el Chrome instalado (channel chrome)', async () => {
    const chromium = falso(() => ({ nombre: 'chrome' }));
    const r = await lanzarNavegador(chromium, { base, plataforma: 'win32' });
    assert.equal(r.navegador.nombre, 'chrome');
    assert.match(r.descripcion, /chrome/i);
    assert.deepEqual(chromium.llamadas, [{ channel: 'chrome', headless: true }]);
  });

  test('si Chrome falla, usa el Chromium que ya bajó Playwright (executablePath)', async () => {
    const f = path.join(base, 'chromium-1228', 'chrome-win64', 'chrome.exe');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '');
    const chromium = falso((o) => (o.channel ? new Error('Chromium distribution chrome is not found') : { nombre: 'local' }));
    const r = await lanzarNavegador(chromium, { base, plataforma: 'win32' });
    assert.equal(r.navegador.nombre, 'local');
    assert.equal(chromium.llamadas[1].executablePath, f);
    assert.equal(chromium.llamadas[1].headless, true);
  });

  test('sin ninguno: error claro con cómo resolverlo', async () => {
    const vacio = tmp('okit-pw-vacio-');
    try {
      const chromium = falso(() => new Error('no está'));
      await assert.rejects(
        lanzarNavegador(chromium, { base: vacio, plataforma: 'win32' }),
        /no hay navegador: instalá Google Chrome o corré `npx playwright install chromium`/,
      );
    } finally {
      borrar(vacio);
    }
  });

  test('cargarPlaywright: si no está instalado, dice que corra npm install en la raíz', async () => {
    await assert.rejects(
      cargarPlaywright(async () => {
        throw Object.assign(new Error("Cannot find package 'playwright'"), { code: 'ERR_MODULE_NOT_FOUND' });
      }),
      /corré npm install en la raíz/,
    );
  });

  test('cargarPlaywright devuelve chromium', async () => {
    const chromium = {};
    assert.equal(await cargarPlaywright(async () => ({ chromium })), chromium);
    assert.equal(await cargarPlaywright(async () => ({ default: { chromium } })), chromium);
  });
});

// ---------- recorrido real contra un servidor local ----------

const PAGINA = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Página de prueba</title>
<link rel="icon" href="data:,">
<style>
:root { color-scheme: light dark; --bg: #ffffff; --fg: #111111; }
@media (prefers-color-scheme: dark) { :root { --bg: #101418; --fg: #eeeeee; } }
body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg); color: var(--fg); }
header { display: flex; gap: 16px; padding: 24px; }
section { min-height: 700px; padding: 48px; }
footer { padding: 48px; }
.pulso { width: 40px; height: 40px; background: tomato; animation: pulso 2s ease-in-out infinite; }
@keyframes pulso { from { opacity: 1; transform: scale(1); } to { opacity: .4; transform: scale(1.2); } }
@media (prefers-reduced-motion: reduce) { .pulso { animation: none; } }
button { padding: 8px 16px; transition: background-color .2s; }
button:hover { background: gold; }
a:focus-visible { outline: 3px solid royalblue; }
</style></head>
<body>
<header><a href="#uno">Uno</a><button type="button">Empezar</button></header>
<main>
  <section id="uno"><h1>Título de prueba</h1><p>Un párrafo con texto para el LCP.</p><div class="pulso"></div></section>
  <section><h2>Segunda sección</h2><p>Más texto.</p></section>
  <section><h3>Tercera sección</h3><p>Todavía más texto.</p></section>
</main>
<footer><p>Pie de página</p></footer>
<script>console.error('error de consola del test');</script>
</body></html>`;

const PAGINA_LOGIN = `<!doctype html><html><head><meta charset="utf-8"><title>Entrá</title></head>
<body><main><form><input type="text" name="u"><input type="password" name="p"></form></main></body></html>`;

// Lo que el servidor responde cuando llega el encabezado x-sesion: prueba (solo lo pone el módulo de --preparar).
const PAGINA_SESION = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Con sesión simulada</title>
<link rel="icon" href="data:,"></head>
<body><header><a href="#a">Inicio</a></header>
<main><section id="a"><h1>Hola, sesión simulada</h1><p>Contenido que solo ve quien tiene sesión.</p></section></main>
<script>console.error('sesion simulada activa');</script></body></html>`;

// Páginas que apuntan a un host no local (.invalid nunca resuelve: el test no usa red).
const PAGINA_EXTERNA = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Con recursos externos</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="http://ejemplo.invalid/estilos.css"><script src="http://ejemplo.invalid/a.js"></script></head>
<body><header><a href="#a">Inicio</a></header><main><section id="a"><h1>Recursos externos</h1><img src="http://cdn.ejemplo.invalid/logo.png" alt="logo"></section></main></body></html>`;

// T-037: páginas que piden hosts externos que el módulo de --preparar simula (o no). Dejan en la consola (warning) lo que recibieron.
const paginaConScript = (titulo, script) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${titulo}</title>
<link rel="icon" href="data:,"></head>
<body><header><a href="#a">Inicio</a></header><main><section id="a"><h1>${titulo}</h1><ul id="lista"></ul></section></main>
<script>${script}</script></body></html>`;

const PAGINA_DATOS = paginaConScript(
  'Datos simulados',
  `const avisar = (m) => console.warn(m);
fetch('https://demo.ejemplo.invalid/rest/items').then((r) => r.json()).then((d) => {
  document.getElementById('lista').textContent = d.items.join(',');
  avisar('datos-demo: ' + d.items.join(','));
}).catch(() => avisar('datos-demo: FALLO'));
fetch('https://otro.ejemplo.invalid/ping').catch(() => {});`,
);

const PAGINA_SALIDAS = paginaConScript(
  'Salidas que el módulo intenta mandar',
  `for (const u of ['http://continuar.ejemplo.invalid/c', 'http://traer.ejemplo.invalid/f', '/api/espejo', 'http://pagina.ejemplo.invalid/p', 'http://redir.ejemplo.invalid/r']) {
  fetch(u).then(() => console.warn('salida-ok: ' + u)).catch(() => console.warn('salida-fallo: ' + u));
}`,
);

const PAGINA_NAVEGA = paginaConScript('Navega afuera', `setTimeout(() => location.replace('http://nav.ejemplo.invalid/p'), 50);`);

function servidor(vistos = []) {
  const srv = http.createServer((req, res) => {
    const html = { '/datos': PAGINA_DATOS, '/salidas': PAGINA_SALIDAS, '/navega': PAGINA_NAVEGA }[req.url];
    if (html) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (req.url === '/api/espejo') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('local');
    }
    if (req.url === '/redir') {
      res.writeHead(302, { Location: 'http://ejemplo.invalid/afuera' });
      return res.end();
    }
    if (req.url === '/salto') {
      res.writeHead(302, { Location: '/redir' }); // local -> local -> afuera: el segundo salto no pasa por route()
      return res.end();
    }
    if (req.url === '/externo') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PAGINA_EXTERNA);
    }
    if (req.url === '/' || req.url === '/login') vistos.push({ url: req.url, sesion: req.headers['x-sesion'] ?? null });
    if (req.headers['x-sesion'] === 'prueba' && req.url !== '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PAGINA_SESION);
    }
    if (req.url === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PAGINA_LOGIN);
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(PAGINA);
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv)));
}

// Motivo para saltear los tests con navegador, o false si se pueden correr.
async function motivoSinNavegador() {
  if (process.env.ORQ_AGENTE) return 'adentro de un agente: la corre el despachador al integrar';
  let chromium;
  try {
    chromium = await cargarPlaywright();
  } catch (e) {
    return `sin Playwright: ${e.message}`;
  }
  try {
    const { navegador } = await lanzarNavegador(chromium);
    await navegador.close();
  } catch (e) {
    return `sin navegador: ${e.message}`;
  }
  return false;
}
const salteo = await motivoSinNavegador();

describe('recorrer: contra un servidor local', { skip: salteo }, () => {
  let srv;
  let url;
  let out;
  let res;
  let archivos;
  let medidas;
  let indice;

  before(async () => {
    srv = await servidor();
    url = `http://127.0.0.1:${srv.address().port}/`;
    out = tmp('okit-recorrer-');
    res = await recorrer({ url, salida: path.join(out, 'cap') });
    archivos = fs.readdirSync(path.join(out, 'cap'));
    medidas = JSON.parse(fs.readFileSync(path.join(out, 'cap', 'medidas.json'), 'utf8'));
    indice = fs.readFileSync(path.join(out, 'cap', 'indice.md'), 'utf8');
  });
  after(() => {
    srv?.close();
    srv?.closeAllConnections?.();
    if (out) borrar(out);
  });

  const COMBOS = ['1440-claro', '1440-oscuro', '390-claro', '390-oscuro'];

  test('captura completa en los dos anchos y los dos esquemas', () => {
    for (const c of COMBOS) assert.ok(archivos.includes(`${c}-completa.png`), `falta ${c}-completa.png`);
  });

  test('una captura por sección (header, tres sections y footer) en cada combinación', () => {
    for (const c of COMBOS) {
      const s = archivos.filter((a) => a.startsWith(`${c}-seccion-`));
      assert.equal(s.length, 5, `${c}: ${s.join(', ')}`);
    }
  });

  test('secuencia de scroll, normal y con movimiento reducido', () => {
    for (const c of COMBOS) {
      assert.ok(archivos.includes(`${c}-scroll-01.png`), `${c}: falta scroll-01`);
      assert.ok(archivos.filter((a) => a.startsWith(`${c}-scroll-0`) && !a.includes('reducido')).length >= 2, `${c}: pocas pantallas`);
      assert.ok(archivos.includes(`${c}-scroll-reducido-01.png`), `${c}: falta scroll-reducido-01`);
    }
  });

  test('hover y foco de los botones y enlaces', () => {
    for (const c of COMBOS) {
      assert.ok(archivos.some((a) => a.startsWith(`${c}-hover-01-`)), `${c}: falta hover`);
      assert.ok(archivos.some((a) => a.startsWith(`${c}-foco-01-`)), `${c}: falta foco`);
    }
  });

  test('las capturas son PNG de verdad y la de 390 es angosta', () => {
    const png = fs.readFileSync(path.join(out, 'cap', '390-claro-completa.png'));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), 390, 'ancho de 390 px (deviceScaleFactor 1)');
    assert.equal(fs.readFileSync(path.join(out, 'cap', '1440-claro-completa.png')).readUInt32BE(16), 1440);
  });

  test('medidas.json: la animación CSS con su duración, easing y propiedades', () => {
    for (const c of COMBOS.filter((x) => x.endsWith('claro'))) {
      const a = medidas.combinaciones[c].animaciones.find((x) => x.nombre === 'pulso');
      assert.ok(a, `${c}: sin animación pulso`);
      assert.equal(a.duracion_ms, 2000);
      assert.equal(a.easing, 'ease-in-out');
      assert.equal(a.iteraciones, 'Infinity');
      assert.ok(a.propiedades.includes('opacity') && a.propiedades.includes('transform'), a.propiedades.join(','));
    }
  });

  test('medidas.json: la transición del hover queda registrada aunque termine antes de medir, y con movimiento reducido no hay animación', () => {
    const m = medidas.combinaciones['1440-claro'];
    const t = m.animaciones.find((x) => x.tipo === 'CSSTransition' && x.nombre === 'background-color');
    assert.ok(t, `sin transición: ${JSON.stringify(m.animaciones.map((x) => x.tipo + ':' + x.nombre))}`);
    assert.equal(t.duracion_ms, 200);
    assert.ok(!m.animaciones_movimiento_reducido.some((x) => x.nombre === 'pulso'), 'con reduced-motion no debería correr pulso');
  });

  test('medidas.json: el error de consola, LCP y CLS numéricos', () => {
    for (const c of COMBOS) {
      const m = medidas.combinaciones[c];
      assert.ok(m.consola.some((e) => e.tipo === 'error' && /error de consola del test/.test(e.texto)), `${c}: sin el error de consola`);
      assert.equal(typeof m.lcp_ms, 'number', `${c}: lcp`);
      assert.equal(typeof m.cls, 'number', `${c}: cls`);
    }
  });

  test('medidas.json: los colores cambian con el esquema y las fuentes son una lista', () => {
    const claro = medidas.combinaciones['1440-claro'].colores.body;
    const oscuro = medidas.combinaciones['1440-oscuro'].colores.body;
    assert.equal(claro.color, 'rgb(17, 17, 17)');
    assert.equal(oscuro.color, 'rgb(238, 238, 238)');
    assert.notEqual(claro['background-color'], oscuro['background-color']);
    assert.ok(Array.isArray(medidas.combinaciones['1440-claro'].fuentes));
    assert.ok(medidas.combinaciones['1440-claro'].colores.h1, 'colores de h1');
  });

  test('indice.md menciona cada archivo de captura con su descripción', () => {
    const capturas = archivos.filter((a) => a.endsWith('.png'));
    assert.ok(capturas.length >= 40, `solo ${capturas.length} capturas`);
    for (const a of capturas) assert.ok(indice.includes(a), `indice.md no menciona ${a}`);
    assert.ok(indice.includes('medidas.json'));
    assert.match(indice, /1440 px/);
    assert.match(indice, /390 px/);
    assert.match(indice, /oscuro/);
    assert.ok(indice.includes(url));
  });

  test('sin --video no se graba video; el resultado devuelve la lista de archivos', () => {
    assert.ok(!archivos.some((a) => a.endsWith('.webm')));
    assert.ok(res.archivos.length >= archivos.filter((a) => a.endsWith('.png')).length);
  });

  test('si la página pide login (input password visible), avisa y no sigue', async () => {
    const o = tmp('okit-recorrer-login-');
    try {
      await assert.rejects(recorrer({ url: `${url}login`, salida: path.join(o, 'cap') }), /login/i);
      const hay = fs.existsSync(path.join(o, 'cap')) ? fs.readdirSync(path.join(o, 'cap')).filter((a) => a.endsWith('.png')) : [];
      assert.equal(hay.length, 0, 'no debe interactuar ni capturar');
    } finally {
      borrar(o);
    }
  });
});

// ---------- --preparar contra un servidor local (módulo de ejemplo en la carpeta temporal) ----------

// Módulo de ejemplo: agrega un encabezado de "sesión simulada" y deja anotado qué recibió y cuándo se cerró el contexto.
const MODULO_EJEMPLO = `import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const bitacora = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bitacora.jsonl');
const anotar = (o) => fs.appendFileSync(bitacora, JSON.stringify(o) + '\\n');
export async function preparar(browser, contextOptions, { colorScheme }) {
  anotar({ evento: 'preparar', contextOptions, colorScheme });
  const ctx = await browser.newContext({ ...contextOptions, extraHTTPHeaders: { 'x-sesion': 'prueba' } });
  ctx.on('close', () => anotar({ evento: 'cerrado', colorScheme }));
  return ctx;
}
`;

describe('recorrer: --preparar contra un servidor local', { skip: salteo }, () => {
  let srv;
  let url;
  let dir;
  let modulo;
  let bitacora;
  let out;
  let archivos;
  let medidas;
  let indice;
  const vistos = [];
  const leerBitacora = () => (fs.existsSync(bitacora) ? fs.readFileSync(bitacora, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

  before(async () => {
    srv = await servidor(vistos);
    url = `http://127.0.0.1:${srv.address().port}/`;
    dir = tmp('okit-preparar-nav-');
    modulo = path.join(dir, 'sesion-simulada.mjs');
    bitacora = path.join(dir, 'bitacora.jsonl');
    fs.writeFileSync(modulo, MODULO_EJEMPLO);
    out = path.join(dir, 'cap');
    await recorrer({ url, salida: out, preparar: modulo, root: dir });
    archivos = fs.readdirSync(out);
    medidas = JSON.parse(fs.readFileSync(path.join(out, 'medidas.json'), 'utf8'));
    indice = fs.readFileSync(path.join(out, 'indice.md'), 'utf8');
  });
  after(() => {
    srv?.close();
    srv?.closeAllConnections?.();
    if (dir) borrar(dir);
  });

  const COMBOS = ['1440-claro', '1440-oscuro', '390-claro', '390-oscuro'];

  test('el servidor ve el encabezado que puso el módulo en todas las páginas pedidas', () => {
    const raiz = vistos.filter((v) => v.url === '/');
    assert.ok(raiz.length >= 8, `solo ${raiz.length} pedidos`);
    assert.ok(raiz.every((v) => v.sesion === 'prueba'), JSON.stringify(raiz));
  });

  test('las medidas de las cuatro combinaciones reflejan la respuesta con sesión', () => {
    for (const c of COMBOS) {
      assert.ok(medidas.combinaciones[c].consola.some((e) => /sesion simulada activa/.test(e.texto)), `${c}: sin el mensaje de la página con sesión`);
      assert.ok(!medidas.combinaciones[c].consola.some((e) => /error de consola del test/.test(e.texto)), `${c}: se recorrió la página pública`);
    }
  });

  test('las capturas son las de la página con sesión: header y una sección, no las cinco de la pública', () => {
    for (const c of COMBOS) {
      const s = archivos.filter((a) => a.startsWith(`${c}-seccion-`));
      assert.equal(s.length, 2, `${c}: ${s.join(', ')}`);
    }
  });

  test('preparar recibe contextOptions con viewport y colorScheme (y reducedMotion) de cada combinación', () => {
    const ev = leerBitacora().filter((e) => e.evento === 'preparar');
    assert.equal(ev.length, 4);
    const claves = ev.map((e) => `${e.contextOptions.viewport.width}-${e.colorScheme}`).sort();
    assert.deepEqual(claves, ['1440-dark', '1440-light', '390-dark', '390-light']);
    for (const e of ev) {
      assert.equal(e.contextOptions.colorScheme, e.colorScheme);
      assert.equal(typeof e.contextOptions.viewport.height, 'number');
      assert.equal(e.contextOptions.reducedMotion, 'no-preference');
      assert.equal(e.contextOptions.acceptDownloads, false);
      assert.equal(e.contextOptions.recordVideo, undefined, 'sin --video no se pide video');
    }
  });

  test('el script cierra cada contexto que devuelve el módulo', () => {
    assert.equal(leerBitacora().filter((e) => e.evento === 'cerrado').length, 4);
  });

  test('indice.md y medidas.json anotan que se usó --preparar, con la ruta y no el contenido', () => {
    assert.match(indice, /--preparar/);
    assert.ok(indice.includes('sesion-simulada.mjs'));
    assert.ok(!indice.includes('x-sesion'), 'el índice no debe copiar el contenido del módulo');
    assert.ok(typeof medidas.preparar === 'string' && medidas.preparar.endsWith('sesion-simulada.mjs'), String(medidas.preparar));
    assert.ok(!JSON.stringify(medidas).includes('x-sesion'));
  });

  test('con --video, contextOptions trae recordVideo', async () => {
    const o = tmp('okit-preparar-video-');
    const log = path.join(o, 'bitacora.jsonl');
    try {
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(m, `import fs from 'node:fs';
export async function preparar(browser, opts) { fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ video: Boolean(opts.recordVideo) }) + '\\n'); return browser.newContext(opts); }
`);
      await recorrer({ url, salida: path.join(o, 'cap'), preparar: m, video: true, root: o });
      const filas = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(filas.length, 4);
      assert.ok(filas.every((f) => f.video === true));
    } finally {
      borrar(o);
    }
  });

  test('si lo que devuelve preparar no tiene newPage, frena con un error claro', async () => {
    const o = tmp('okit-preparar-malo-');
    try {
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(m, 'export async function preparar() { return { nada: true }; }\n');
      await assert.rejects(recorrer({ url, salida: path.join(o, 'cap'), preparar: m, root: o }), /preparar.*newPage|newPage.*preparar/s);
    } finally {
      borrar(o);
    }
  });

  test('el aviso de campo de contraseña sigue: si la página con sesión igual muestra un login, corta', async () => {
    const o = tmp('okit-preparar-login-');
    try {
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(m, MODULO_EJEMPLO);
      await assert.rejects(recorrer({ url: `${url}login`, salida: path.join(o, 'cap'), preparar: m, root: o }), /login/i);
      const hay = fs.existsSync(path.join(o, 'cap')) ? fs.readdirSync(path.join(o, 'cap')).filter((a) => a.endsWith('.png')) : [];
      assert.equal(hay.length, 0, 'no debe capturar');
    } finally {
      borrar(o);
    }
  });

  // Módulo que NO bloquea nada: solo anota cómo terminó cada request a un host no local.
  const MODULO_ESPIA = (log) => `import fs from 'node:fs';
const anotar = (o) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + '\\n');
export async function preparar(browser, opts) {
  const ctx = await browser.newContext({ ...opts, extraHTTPHeaders: { 'x-sesion': 'prueba' } });
  ctx.on('requestfailed', (r) => { if (!r.url().startsWith('http://127.0.0.1')) anotar({ url: r.url(), error: r.failure()?.errorText }); });
  ctx.on('requestfinished', (r) => { if (!r.url().startsWith('http://127.0.0.1')) anotar({ url: r.url(), error: 'terminó' }); });
  return ctx;
}
`;

  test('con --preparar se aborta (blockedbyclient) todo request a un host no local y se cuenta por host', async () => {
    const o = tmp('okit-preparar-externo-');
    const log = path.join(o, 'externas.jsonl');
    try {
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(m, MODULO_ESPIA(log));
      await recorrer({ url: `${url}externo`, salida: path.join(o, 'cap'), preparar: m, root: o });
      const filas = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.ok(filas.length >= 3, JSON.stringify(filas));
      assert.ok(filas.every((f) => /^net::ERR_BLOCKED_BY_CLIENT/.test(f.error)), `algún request salió o falló por otra causa: ${JSON.stringify(filas)}`);
      const medidas2 = JSON.parse(fs.readFileSync(path.join(o, 'cap', 'medidas.json'), 'utf8'));
      for (const c of COMBOS) {
        const b = medidas2.combinaciones[c].requests_externas_bloqueadas;
        assert.ok(b.total >= 3, `${c}: ${JSON.stringify(b)}`);
        assert.deepEqual(Object.keys(b.hosts).sort(), ['cdn.ejemplo.invalid', 'ejemplo.invalid']);
      }
      const texto = JSON.stringify(medidas2);
      assert.ok(!texto.includes('estilos.css') && !texto.includes('logo.png'), 'solo el host, no la URL completa');
      const ind = fs.readFileSync(path.join(o, 'cap', 'indice.md'), 'utf8');
      assert.match(ind, /bloquead/i);
      assert.ok(ind.includes('ejemplo.invalid') && !ind.includes('estilos.css'));
    } finally {
      borrar(o);
    }
  });

  test('sin --preparar no se bloquea nada ni aparece el contador', async () => {
    const o = tmp('okit-sin-preparar-externo-');
    try {
      await recorrer({ url: `${url}externo`, salida: path.join(o, 'cap') });
      const medidas2 = JSON.parse(fs.readFileSync(path.join(o, 'cap', 'medidas.json'), 'utf8'));
      assert.equal(medidas2.combinaciones['1440-claro'].requests_externas_bloqueadas, undefined);
    } finally {
      borrar(o);
    }
  });

  test('si la página redirige a un host no local (directo o en dos saltos), frena con un error claro y sin capturar', async () => {
    const o = tmp('okit-preparar-redir-');
    try {
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(m, MODULO_ESPIA(path.join(o, 'externas.jsonl')));
      for (const ruta of ['redir', 'salto']) {
        await assert.rejects(
          recorrer({ url: `${url}${ruta}`, salida: path.join(o, 'cap'), preparar: m, root: o }),
          /con --preparar solo se recorren hosts locales; la página fue a ejemplo.invalid/,
          ruta,
        );
      }
      const hay = fs.existsSync(path.join(o, 'cap')) ? fs.readdirSync(path.join(o, 'cap')).filter((a) => a.endsWith('.png')) : [];
      assert.equal(hay.length, 0, 'no debe capturar');
    } finally {
      borrar(o);
    }
  });

  // ---------- T-037 (K-010): lo que el módulo simula con route.fulfill llega a la página; lo demás sigue bloqueado ----------

  // Corre el recorrido de `ruta` con un módulo de preparar que define `cuerpo` (usa `ctx` y `opts`). Devuelve medidas y la bitácora de fallos.
  const recorrerConModulo = async (ruta, cuerpo) => {
    const o = tmp('okit-preparar-sim-');
    try {
      const log = path.join(o, 'fallos.jsonl');
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(
        m,
        `import fs from 'node:fs';
export async function preparar(browser, opts) {
  const ctx = await browser.newContext(opts);
  ctx.on('requestfailed', (r) => { if (!r.url().startsWith('http://127.0.0.1')) fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ url: r.url(), error: r.failure()?.errorText }) + '\\n'); });
${cuerpo}
  return ctx;
}
`,
      );
      await recorrer({ url: `${url}${ruta}`, salida: path.join(o, 'cap'), preparar: m, root: o });
      const medidas2 = JSON.parse(fs.readFileSync(path.join(o, 'cap', 'medidas.json'), 'utf8'));
      const fallos = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
      return { medidas: medidas2, fallos, indice: fs.readFileSync(path.join(o, 'cap', 'indice.md'), 'utf8') };
    } finally {
      borrar(o);
    }
  };

  const SIMULA_DEMO = `  await ctx.route('https://demo.ejemplo.invalid/rest/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ items: ['manzana', 'pera'] }) }));`;

  test('K-010: la fixture que el módulo simula con route.fulfill (host externo) llega a la página en las cuatro combinaciones y no cuenta como bloqueada', async () => {
    const r = await recorrerConModulo('datos', SIMULA_DEMO);
    for (const c of COMBOS) {
      const m = r.medidas.combinaciones[c];
      assert.ok(m.consola.some((e) => e.texto === 'datos-demo: manzana,pera'), `${c}: la página no recibió la fixture: ${JSON.stringify(m.consola)}`);
      assert.ok(!m.consola.some((e) => /FALLO/.test(e.texto)), `${c}: el fetch simulado falló`);
      assert.ok(!('demo.ejemplo.invalid' in m.requests_externas_bloqueadas.hosts), `${c}: contó como bloqueado lo simulado: ${JSON.stringify(m.requests_externas_bloqueadas)}`);
    }
    assert.ok(!r.indice.includes('demo.ejemplo.invalid'), 'el índice no debe listar el host simulado como bloqueado');
  });

  test('K-010: lo externo que el módulo no atiende se sigue bloqueando y contando por host', async () => {
    const r = await recorrerConModulo('datos', SIMULA_DEMO);
    for (const c of COMBOS) {
      const b = r.medidas.combinaciones[c].requests_externas_bloqueadas;
      assert.deepEqual(Object.keys(b.hosts), ['otro.ejemplo.invalid'], `${c}: ${JSON.stringify(b)}`);
      assert.equal(b.total, b.hosts['otro.ejemplo.invalid']);
    }
    const afuera = r.fallos.filter((f) => /otro\.ejemplo\.invalid/.test(f.url));
    assert.ok(afuera.length >= 4, JSON.stringify(r.fallos));
    assert.ok(afuera.every((f) => /ERR_BLOCKED_BY_CLIENT/.test(f.error)), JSON.stringify(afuera));
  });

  test('K-010: si el módulo manda a la red con route.continue(), route.fetch() (también desde page.route) o con un redirect simulado a afuera, se aborta y se cuenta', async () => {
    const r = await recorrerConModulo(
      'salidas',
      `  await ctx.route('http://continuar.ejemplo.invalid/**', (route) => route.continue());
  await ctx.route('http://traer.ejemplo.invalid/**', async (route) => { const resp = await route.fetch(); await route.fulfill({ response: resp }); });
  await ctx.route('**/api/espejo', (route) => route.continue({ url: 'http://espejo.ejemplo.invalid/x' }));
  ctx.on('page', (p) => p.route('http://pagina.ejemplo.invalid/**', (route) => route.continue()));
  await ctx.route('http://redir.ejemplo.invalid/**', (route) => route.fulfill({ status: 302, headers: { location: 'http://final.ejemplo.invalid/z', 'access-control-allow-origin': '*' } }));`,
    );
    // redir.ejemplo.invalid lo simula el módulo (no cuenta); lo que cuenta es el host al que el redirect simulado lleva.
    const esperados = ['continuar', 'espejo', 'final', 'pagina', 'traer'].map((h) => `${h}.ejemplo.invalid`);
    for (const c of COMBOS) {
      const m = r.medidas.combinaciones[c];
      const hosts = Object.keys(m.requests_externas_bloqueadas.hosts).sort();
      assert.deepEqual(hosts, esperados, `${c}: ${JSON.stringify(m.requests_externas_bloqueadas)}`);
      assert.ok(!m.consola.some((e) => /salida-ok/.test(e.texto)), `${c}: alguna salida llegó a la página: ${JSON.stringify(m.consola)}`);
    }
    assert.ok(r.fallos.length >= 4, JSON.stringify(r.fallos));
    assert.ok(r.fallos.every((f) => /ERR_BLOCKED_BY_CLIENT/.test(f.error)), `algo falló por otra causa (¿salió a la red?): ${JSON.stringify(r.fallos)}`);
  });

  test('K-010: el módulo no puede quitar el bloqueo con unroute() ni unrouteAll()', async () => {
    const r = await recorrerConModulo(
      'datos',
      `  await ctx.unroute('**/*');
  await ctx.unrouteAll();
${SIMULA_DEMO}`,
    );
    for (const c of COMBOS) {
      assert.deepEqual(Object.keys(r.medidas.combinaciones[c].requests_externas_bloqueadas.hosts), ['otro.ejemplo.invalid'], c);
    }
    assert.ok(r.fallos.some((f) => /otro\.ejemplo\.invalid/.test(f.url) && /ERR_BLOCKED_BY_CLIENT/.test(f.error)), JSON.stringify(r.fallos));
  });

  test('K-010: unroute(url, handler) del módulo quita su propio handler y deja el bloqueo', async () => {
    const r = await recorrerConModulo(
      'datos',
      `  const h = (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"items":["x"]}' });
  await ctx.route('https://demo.ejemplo.invalid/rest/**', h);
  await ctx.unroute('https://demo.ejemplo.invalid/rest/**', h);`,
    );
    for (const c of COMBOS) {
      const m = r.medidas.combinaciones[c];
      assert.ok(m.consola.some((e) => e.texto === 'datos-demo: FALLO'), `${c}: el handler quitado siguió respondiendo`);
      assert.deepEqual(Object.keys(m.requests_externas_bloqueadas.hosts).sort(), ['demo.ejemplo.invalid', 'otro.ejemplo.invalid'], c);
    }
  });

  test('K-010: routeFromHAR se rechaza con un error claro', async () => {
    const o = tmp('okit-preparar-har-');
    try {
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(m, "export async function preparar(browser, opts) { const ctx = await browser.newContext(opts); await ctx.routeFromHAR('x.har'); return ctx; }\n");
      await assert.rejects(recorrer({ url, salida: path.join(o, 'cap'), preparar: m, root: o }), /routeFromHAR/);
    } finally {
      borrar(o);
    }
  });

  test('K-010: si el módulo simula la navegación principal a un host no local, frena igual', async () => {
    const o = tmp('okit-preparar-navega-');
    try {
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(
        m,
        `export async function preparar(browser, opts) {
  const ctx = await browser.newContext(opts);
  await ctx.route('http://nav.ejemplo.invalid/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>simulada</body></html>' }));
  return ctx;
}
`,
      );
      await assert.rejects(
        recorrer({ url: `${url}navega`, salida: path.join(o, 'cap'), preparar: m, root: o }),
        /con --preparar solo se recorren hosts locales; la página fue a nav\.ejemplo\.invalid/,
      );
    } finally {
      borrar(o);
    }
  });

  test('K-010: si preparar devuelve un contexto que no salió de browser.newContext() del kit, frena con un error claro', async () => {
    const o = tmp('okit-preparar-ajeno-');
    try {
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(m, 'export async function preparar() { return { newPage: async () => ({}), close: async () => {} }; }\n');
      await assert.rejects(recorrer({ url, salida: path.join(o, 'cap'), preparar: m, root: o }), /browser\.newContext\(\)/);
    } finally {
      borrar(o);
    }
  });

  test('K-010: browser.newPage() no está disponible para el módulo (crearía una página sin el bloqueo)', async () => {
    const o = tmp('okit-preparar-newpage-');
    try {
      const m = path.join(o, 'm.mjs');
      fs.writeFileSync(m, 'export async function preparar(browser, opts) { await browser.newPage(); return browser.newContext(opts); }\n');
      await assert.rejects(recorrer({ url, salida: path.join(o, 'cap'), preparar: m, root: o }), /newPage/);
    } finally {
      borrar(o);
    }
  });
});
