#!/usr/bin/env node
// Recorre una URL pública con un navegador limpio y deja evidencia visual y medidas para rediseñar.
//
//   node scripts/recorrer.mjs --url <url> [--salida docs/auditoria/capturas] [--video] [--preparar <módulo.mjs>]
//
// --preparar: módulo del proyecto que exporta preparar(browser, contextOptions, { colorScheme }) y devuelve el
// BrowserContext ya armado (p. ej. con una sesión simulada). Solo con localhost, 127.0.0.1 o [::1].
//
// Por cada combinación de ancho (1440 y 390 px) y esquema (claro y oscuro): captura completa y por sección,
// secuencia de scroll (normal y con movimiento reducido), hover y foco de los controles principales, medidas.json
// (animaciones, fuentes, colores, consola, LCP, CLS) e indice.md. Ver docs/recorrer.md.
//
// Reglas: solo http/https · contexto nuevo por combinación (sin cookies ni perfil del humano) · nunca private/ ni
// seguro/ · si aparece un campo de contraseña, avisa y no sigue · video solo con --video.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fail, parseArgs, slugify } from './lib/kit.mjs';
import { cargarPlaywright, lanzarNavegador } from './lib/navegador.mjs';

const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const USO = 'uso: node scripts/recorrer.mjs --url <url> [--salida <carpeta>] [--video] [--preparar <módulo.mjs>]';

export const ANCHOS = [
  { ancho: 1440, alto: 900, movil: false },
  { ancho: 390, alto: 844, movil: true },
];
export const ESQUEMAS = [
  { nombre: 'claro', colorScheme: 'light' },
  { nombre: 'oscuro', colorScheme: 'dark' },
];
const MAX_SECCIONES = 12;
const MAX_PANTALLAS = 15;
const MAX_CONTROLES = 8;
const MARGEN_PX = 16;

const dos = (n) => String(n).padStart(2, '0');
const sellar = (d) => `${d.getFullYear()}${dos(d.getMonth() + 1)}${dos(d.getDate())}-${dos(d.getHours())}${dos(d.getMinutes())}`;
const primeraLinea = (s) => String(s).split('\n')[0].slice(0, 200);
const dentroDe = (carpeta, destino) => {
  const rel = path.relative(carpeta.toLowerCase(), destino.toLowerCase());
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

// Valida lo que pidió el humano antes de abrir nada. Devuelve { url, salida } (salida absoluta).
export function validarEntrada({ url, salida, root = SCRIPT_ROOT, ahora = new Date() } = {}) {
  if (!url || typeof url !== 'string') throw new Error(`falta --url. ${USO}`);
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`la URL no es válida: "${url}". ${USO}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`solo se recorren URLs http o https (recibí "${u.protocol}")`);
  }
  if (u.username || u.password) throw new Error('la URL trae usuario y contraseña: este script solo recorre páginas públicas, sin login');
  const host = u.host.toLowerCase().replace(/[^a-z0-9.-]+/g, '-');
  const destino = path.resolve(root, typeof salida === 'string' && salida ? salida : path.join('docs', 'auditoria', 'capturas', `${host}-${sellar(ahora)}`));
  for (const d of ['private', 'seguro']) {
    if (dentroDe(path.join(root, d), destino)) throw new Error(`la salida no puede estar dentro de ${d}/ (${destino})`);
  }
  return { url: u.href, salida: destino };
}

const HOSTS_LOCALES = ['localhost', '127.0.0.1', '[::1]'];
const MSG_LOCALES = '--preparar solo se permite con URLs locales (localhost, 127.0.0.1, [::1])';

// Exactamente localhost, 127.0.0.1 y [::1]: nada de 0.0.0.0, *.localhost, otras 127.x ni IPs de la LAN.
export function hostEsLocal(url) {
  try {
    return HOSTS_LOCALES.includes(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

// Valida --preparar y carga el módulo del proyecto. Se llama antes de lanzar el navegador. Devuelve la función preparar.
export async function cargarPreparar({ preparar, url, root = SCRIPT_ROOT, cwd = process.cwd() } = {}) {
  if (typeof preparar !== 'string' || !preparar) throw new Error(`falta la ruta del módulo: --preparar <módulo.mjs>. ${USO}`);
  if (!hostEsLocal(url)) {
    let host = url;
    try {
      host = new URL(url).hostname;
    } catch {
      /* queda la URL como vino */
    }
    throw new Error(`${MSG_LOCALES}; recibí "${host}"`);
  }
  const ruta = path.resolve(cwd, preparar);
  if (!fs.existsSync(ruta) || !fs.statSync(ruta).isFile()) throw new Error(`el módulo de --preparar no existe: ${ruta}`);
  const real = fs.realpathSync(ruta);
  for (const d of ['private', 'seguro']) {
    const carpeta = path.join(root, d);
    const reales = [carpeta, fs.existsSync(carpeta) ? fs.realpathSync(carpeta) : carpeta];
    if (reales.some((c) => dentroDe(c, ruta) || dentroDe(c, real))) throw new Error(`el módulo de --preparar no puede estar dentro de ${d}/ (${ruta})`);
  }
  let mod;
  try {
    mod = await import(pathToFileURL(real).href);
  } catch (e) {
    throw new Error(`no se pudo cargar el módulo de --preparar (${ruta}): ${primeraLinea(e.message)}`);
  }
  if (typeof mod.preparar !== 'function') throw new Error(`el módulo de --preparar (${ruta}) tiene que exportar una función preparar(browser, contextOptions, { colorScheme })`);
  return { fn: mod.preparar, ruta };
}

// ---------- código que corre dentro de la página ----------

// Se inyecta antes de que cargue la página: LCP, CLS y las animaciones que empiezan y terminan antes de medir.
function instrumentar() {
  const m = { lcp: null, cls: 0, vistas: [] };
  window.__orq = m;
  const describir = (el) => {
    if (!el || !el.tagName) return '';
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    return el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (cls ? `.${cls}` : '');
  };
  const extraer = (a) => {
    let t = {};
    let props = [];
    let easings = [];
    const ef = a.effect;
    try {
      t = ef.getTiming();
    } catch {
      /* animación sin efecto */
    }
    try {
      const quitar = ['offset', 'computedOffset', 'easing', 'composite'];
      const kfs = ef.getKeyframes();
      props = [...new Set(kfs.flatMap((k) => Object.keys(k)).filter((k) => !quitar.includes(k)))];
      easings = [...new Set(kfs.map((k) => k.easing).filter(Boolean))];
    } catch {
      /* sin keyframes */
    }
    // En una animación CSS el animation-timing-function vive en los keyframes: el del efecto queda en "linear".
    const easing = t.easing && t.easing !== 'linear' ? t.easing : easings.find((x) => x !== 'linear') || t.easing;
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : String(v));
    return {
      tipo: a.constructor.name,
      nombre: a.animationName ?? a.transitionProperty ?? a.id ?? '',
      elemento: describir(ef && ef.target),
      duracion_ms: num(t.duration),
      delay_ms: num(t.delay),
      easing,
      iteraciones: t.iterations === Infinity ? 'Infinity' : t.iterations,
      direccion: t.direction,
      fill: t.fill,
      propiedades: props,
    };
  };
  m.extraer = extraer;
  m.describir = describir;
  const anotar = (e, campo, valor) => {
    try {
      if (m.vistas.length >= 300 || !e.target || !e.target.getAnimations) return;
      for (const a of e.target.getAnimations()) if (a[campo] === valor) m.vistas.push(extraer(a));
    } catch {
      /* el elemento ya no está */
    }
  };
  document.addEventListener('animationstart', (e) => anotar(e, 'animationName', e.animationName), true);
  document.addEventListener('transitionrun', (e) => anotar(e, 'transitionProperty', e.propertyName), true);
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) m.lcp = e.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {
    /* el navegador no lo soporta */
  }
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) if (!e.hadRecentInput) m.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {
    /* el navegador no lo soporta */
  }
}

// Marca con data-orq-seccion las secciones visibles y las devuelve en orden de documento.
function marcarSecciones(max) {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
  };
  const etiqueta = (el) => {
    const h = el.querySelector('h1, h2, h3');
    const t = el.id || el.getAttribute('aria-label') || (h ? h.textContent : '') || '';
    return t.replace(/\s+/g, ' ').trim().slice(0, 40);
  };
  const out = [];
  for (const el of document.querySelectorAll('header, nav, main > section, section, footer')) {
    if (out.length >= max) break;
    if (!visible(el)) continue;
    el.setAttribute('data-orq-seccion', String(out.length + 1));
    out.push({ n: out.length + 1, tag: el.tagName.toLowerCase(), etiqueta: etiqueta(el) });
  }
  return out;
}

// Marca con data-orq-ctrl los botones y enlaces principales: primero header/nav, después el hero, después el resto.
function marcarControles(max) {
  const grupos = [
    'header a[href], header button, nav a[href], nav button',
    'main > section:first-of-type a[href], main > section:first-of-type button, body > section:first-of-type a[href], body > section:first-of-type button, [class*="hero" i] a[href], [class*="hero" i] button',
    'a[href], button, [role="button"]',
  ];
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth && cs.display !== 'none' && cs.visibility !== 'hidden' && !el.disabled;
  };
  const visto = new Set();
  const out = [];
  for (const g of grupos) {
    for (const el of document.querySelectorAll(g)) {
      if (out.length >= max) return out;
      if (visto.has(el) || !visible(el)) continue;
      visto.add(el);
      const texto = (el.getAttribute('aria-label') || el.innerText || el.title || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      el.setAttribute('data-orq-ctrl', String(out.length + 1));
      out.push({ n: out.length + 1, tag: el.tagName.toLowerCase(), etiqueta: texto });
    }
  }
  return out;
}

// Todo lo que se mide al final del recorrido de una combinación.
async function medirPagina() {
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  const m = window.__orq || { vistas: [], lcp: null, cls: 0 };
  const actuales = m.extraer ? document.getAnimations().map(m.extraer) : [];
  const props = ['color', 'background-color', 'border-color'];
  const leer = (el) => {
    const cs = getComputedStyle(el);
    return Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)]));
  };
  const uno = (sel) => {
    const el = document.querySelector(sel);
    return el ? leer(el) : null;
  };
  const fuentes = [];
  if (document.fonts) document.fonts.forEach((f) => fuentes.push({ family: f.family, weight: f.weight, style: f.style, status: f.status }));
  const secciones = [...document.querySelectorAll('[data-orq-seccion]')].map((el) => ({
    seccion: Number(el.getAttribute('data-orq-seccion')),
    elemento: m.describir ? m.describir(el) : el.tagName.toLowerCase(),
    ...leer(el),
  }));
  return {
    animaciones: [...m.vistas, ...actuales],
    fuentes,
    colores: { html: uno('html'), body: uno('body'), h1: uno('h1'), h2: uno('h2'), h3: uno('h3'), a: uno('a'), button: uno('button'), secciones },
    lcp: m.lcp,
    cls: m.cls,
  };
}

function quitarMarcas() {
  for (const el of document.querySelectorAll('[data-orq-seccion], [data-orq-ctrl]')) {
    el.removeAttribute('data-orq-seccion');
    el.removeAttribute('data-orq-ctrl');
  }
}

const sinRepetidos = (lista) => {
  const vistos = new Set();
  return lista.filter((a) => {
    const k = JSON.stringify([a.tipo, a.nombre, a.elemento, a.duracion_ms, a.delay_ms, a.easing, a.iteraciones]);
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
};
const redondear = (n) => (typeof n === 'number' ? Math.round(n * 10) / 10 : null);

// ---------- recorrido ----------

const esHttp = (u) => u.protocol === 'http:' || u.protocol === 'https:';

// Host no local al que lleva una cadena de redirecciones (el navegador no vuelve a pasar por route() en cada salto), o null.
async function redireccionSale(route, resp, desde) {
  let actual = resp;
  let base = desde;
  for (let i = 0; i < 10; i++) {
    const loc = actual.headers().location;
    if (actual.status() < 300 || actual.status() >= 400 || !loc) return null;
    let sig;
    try {
      sig = new URL(loc, base);
    } catch {
      return 'una-url-invalida';
    }
    if (!esHttp(sig)) return null; // el navegador no las sigue
    if (!hostEsLocal(sig.href)) return sig.hostname;
    actual = await route.fetch({ url: sig.href, maxRedirects: 0 });
    base = sig.href;
  }
  return 'demasiadas-redirecciones';
}

// Aborta la request y la cuenta por host (solo el host, nunca la URL completa).
function bloquearRoute(route, host, estado) {
  const req = route.request();
  estado.bloqueadas.set(host, (estado.bloqueadas.get(host) ?? 0) + 1);
  if (req.isNavigationRequest() && req.frame().parentFrame() === null) estado.navegoA ??= host;
  return route.abort('blockedbyclient');
}

// Host no local de una URL http(s), o null si es local o no es http(s). Una URL que no se puede leer cuenta como no local.
function hostDeAfuera(urlTexto, base) {
  let u;
  try {
    u = new URL(urlTexto, base);
  } catch {
    return 'una-url-invalida';
  }
  if (!esHttp(u)) return null;
  return hostEsLocal(u.href) ? null : u.hostname;
}

// Con --preparar: todo http(s) que no sea local se aborta antes de salir, incluidas las redirecciones a otro host.
// Así la sesión simulada del módulo (cookies, encabezados) no viaja a ningún host de afuera. Cuenta por host.
// Se registra con la función route original, ANTES de devolverle el contexto al módulo: Playwright corre los handlers
// del último registrado al primero, así que los del módulo van antes y este atiende solo lo que ellos dejan pasar
// (route.fallback() o sin handler). Lo que el módulo responde con route.fulfill no llega acá ni cuenta como bloqueado (K-010).
async function limitarALocal(rutaReal, estado) {
  await rutaReal('**/*', async (route) => {
    const req = route.request();
    let u;
    try {
      u = new URL(req.url());
    } catch {
      return route.abort('blockedbyclient');
    }
    if (!esHttp(u)) return route.continue();
    if (!hostEsLocal(u.href)) return bloquearRoute(route, u.hostname, estado);
    let resp;
    try {
      resp = await route.fetch({ maxRedirects: 0 });
      const afuera = await redireccionSale(route, resp, u.href);
      if (afuera) return bloquearRoute(route, afuera, estado);
    } catch {
      return route.abort('failed');
    }
    return route.fulfill({ response: resp });
  });
}

const MSG_HAR = '--preparar no admite routeFromHAR (no se puede garantizar que nada salga de la máquina); respondé con route.fulfill';

// Route que ven los handlers del módulo: fulfill, fallback, abort y request pasan tal cual, pero lo que mandaría a la red
// (continue y fetch) se revisa antes. Si el destino (o la URL sobreescrita con { url }) no es local, se aborta y se cuenta.
function protegerRoute(route, estado) {
  const req = route.request();
  const propios = {
    // Un continue() a un destino local pasa por el handler del kit (fallback), que revisa también las redirecciones.
    async continue(opts) {
      const afuera = hostDeAfuera(opts?.url ?? req.url());
      if (afuera) return bloquearRoute(route, afuera, estado);
      return route.fallback(opts);
    },
    // Sigue las redirecciones de a una (el navegador de Playwright las seguiría solo): si alguna sale de lo local, aborta.
    async fetch(opts = {}) {
      let actual = opts.url ?? req.url();
      let sig = { ...opts };
      const salir = async (host) => {
        await bloquearRoute(route, host, estado);
        throw new Error(`con --preparar no se puede salir a ${host}: el kit bloqueó route.fetch()`);
      };
      let afuera = hostDeAfuera(actual);
      if (afuera) return salir(afuera);
      const limite = opts.maxRedirects ?? 20;
      let resp = await route.fetch({ ...sig, maxRedirects: 0 });
      for (let saltos = 0; ; saltos++) {
        const estadoHttp = resp.status();
        const loc = resp.headers().location;
        if (estadoHttp < 300 || estadoHttp >= 400 || !loc || limite === 0) return resp;
        if (saltos >= limite) throw new Error('route.fetch: demasiadas redirecciones');
        afuera = hostDeAfuera(loc, actual);
        if (afuera) return salir(afuera);
        const sigUrl = new URL(loc, actual);
        if (!esHttp(sigUrl)) return resp; // el navegador no las sigue
        const metodo = (sig.method ?? req.method()).toUpperCase();
        sig = { ...sig, url: sigUrl.href };
        if (estadoHttp === 303 || ((estadoHttp === 301 || estadoHttp === 302) && metodo === 'POST')) {
          sig.method = 'GET';
          delete sig.postData;
        }
        actual = sigUrl.href;
        resp = await route.fetch({ ...sig, maxRedirects: 0 });
      }
    },
    // Una respuesta simulada pasa tal cual, salvo un redirect (3xx) a un host no local: el navegador lo seguiría sin volver a pasar por route().
    async fulfill(opts = {}) {
      const estadoHttp = opts.status ?? opts.response?.status() ?? 200;
      if (estadoHttp >= 300 && estadoHttp < 400) {
        const headers = { ...(opts.response?.headers() ?? {}) };
        for (const [k, v] of Object.entries(opts.headers ?? {})) headers[k.toLowerCase()] = v;
        if (headers.location) {
          const afuera = hostDeAfuera(String(headers.location), req.url());
          if (afuera) return bloquearRoute(route, afuera, estado);
        }
      }
      return route.fulfill(opts);
    },
  };
  return new Proxy(route, {
    get(objetivo, prop) {
      if (Object.hasOwn(propios, prop)) return propios[prop];
      const v = Reflect.get(objetivo, prop, objetivo);
      return typeof v === 'function' ? v.bind(objetivo) : v;
    },
  });
}

const mismaUrl = (a, b) => a === b || (a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags);

// Cambia route/unroute/unrouteAll/routeFromHAR de un BrowserContext o una Page: los handlers del módulo reciben un route
// protegido, y no puede sacar los del kit (unroute('**/*') o unrouteAll() solo quitan los que registró él).
function protegerRutas(objeto, estado) {
  const original = { route: objeto.route.bind(objeto), unroute: objeto.unroute.bind(objeto) };
  const registrados = [];
  objeto.route = (url, handler, opciones) => {
    // Si el handler del módulo falla, la request no se queda colgada ni tira el proceso: se aborta y queda como aviso.
    const envuelto = async (route, request) => {
      try {
        await handler(protegerRoute(route, estado), request);
      } catch (e) {
        estado.avisos.add(`un route del módulo de --preparar falló: ${primeraLinea(e.message)}`);
        await route.abort('failed').catch(() => {});
      }
    };
    registrados.push({ url, handler, envuelto });
    return original.route(url, envuelto, opciones);
  };
  objeto.unroute = async (url, handler) => {
    for (const r of registrados.filter((x) => mismaUrl(x.url, url) && (handler === undefined || x.handler === handler))) {
      registrados.splice(registrados.indexOf(r), 1);
      await original.unroute(r.url, r.envuelto);
    }
  };
  objeto.unrouteAll = async () => {
    for (const r of registrados.splice(0)) await original.unroute(r.url, r.envuelto);
  };
  objeto.routeFromHAR = async () => {
    throw new Error(MSG_HAR);
  };
}

// El `browser` que recibe el módulo de --preparar: su newContext() devuelve contextos ya protegidos (el bloqueo del kit
// registrado primero, route/unroute y las páginas envueltos) y los anota en `creados`. browser.newPage() crearía una página
// sin protección: no está.
function navegadorProtegido(navegador, estado, creados) {
  const paginas = new WeakSet();
  const protegerPagina = (page) => {
    if (!paginas.has(page)) {
      paginas.add(page);
      protegerRutas(page, estado);
    }
    return page;
  };
  const proxy = new Proxy(navegador, {
    get(objetivo, prop) {
      if (prop === 'newPage') {
        return () => {
          throw new Error('con --preparar no se puede usar browser.newPage() (crea una página sin el bloqueo de hosts externos); usá browser.newContext(opciones) y devolvé el contexto');
        };
      }
      if (prop === 'newContext') {
        return async (opciones) => {
          const context = await objetivo.newContext(opciones);
          try {
            await limitarALocal(context.route.bind(context), estado);
            protegerRutas(context, estado);
            const newPageReal = context.newPage.bind(context);
            context.newPage = async (...args) => protegerPagina(await newPageReal(...args));
            context.on('page', protegerPagina);
            for (const p of context.pages()) protegerPagina(p);
            context.browser = () => proxy;
          } catch (e) {
            await context.close().catch(() => {});
            throw e;
          }
          creados.add(context);
          return context;
        };
      }
      const v = Reflect.get(objetivo, prop, objetivo);
      return typeof v === 'function' ? v.bind(objetivo) : v;
    },
  });
  return proxy;
}

// Con --preparar (`soloLocal`) la sesión simulada no puede salir de la máquina: ni por redirección ni por recursos.
async function cargar(page, url, soloLocal = null) {
  const avisoExterno = () => `con --preparar solo se recorren hosts locales; la página fue a ${soloLocal.navegoA}`;
  let resp;
  try {
    resp = await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
  } catch (e) {
    if (soloLocal?.navegoA) throw new Error(avisoExterno());
    throw e;
  }
  if (soloLocal?.navegoA) throw new Error(avisoExterno());
  await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
  await pausa(500);
  const final = new URL(page.url());
  if (soloLocal && !hostEsLocal(final.href)) throw new Error(`con --preparar solo se recorren hosts locales; la página fue a ${final.hostname}`);
  if (final.protocol !== 'http:' && final.protocol !== 'https:') throw new Error(`la página redirigió a ${final.protocol}, que no se recorre`);
  if (await page.locator('input[type="password"]:visible').count()) {
    throw new Error(`la página (${page.url()}) parece pedir login (hay un campo de contraseña visible): no se interactúa más. Este script solo recorre páginas públicas`);
  }
  return resp;
}

async function bajarPorPantallas(page, alto, capturar, prefijo, descripcion) {
  const total = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));
  const pantallas = Math.min(MAX_PANTALLAS, Math.max(1, Math.ceil(total / alto)));
  for (let i = 0; i < pantallas; i++) {
    await page.evaluate((y) => window.scrollTo({ top: y, left: 0, behavior: 'instant' }), i * alto);
    await pausa(400);
    await capturar(`${prefijo}-${dos(i + 1)}.png`, `${descripcion} ${i + 1} de ${pantallas} (scroll ${i * alto} px)`, (p) => page.screenshot({ path: p }));
  }
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  await pausa(300);
  return pantallas;
}

async function recorrerCombinacion({ navegador, url, ancho, esquema, video, salida, entradas, log, preparar }) {
  const nombre = `${ancho.ancho}-${esquema.nombre}`;
  const base = `${ancho.ancho} px, ${esquema.nombre}`;
  const avisos = [];
  const consola = [];
  const dirVideo = path.join(salida, `.video-${nombre}`);
  // Un contexto nuevo por combinación: sin cookies, sin storageState, sin perfil del humano.
  // Con --preparar lo arma el módulo del proyecto (solo URLs locales) a partir de estas mismas opciones.
  const contextOptions = {
    viewport: { width: ancho.ancho, height: ancho.alto },
    deviceScaleFactor: 1,
    colorScheme: esquema.colorScheme,
    reducedMotion: 'no-preference',
    isMobile: ancho.movil,
    hasTouch: ancho.movil,
    acceptDownloads: false,
    ...(video ? { recordVideo: { dir: dirVideo, size: { width: ancho.ancho, height: ancho.alto } } } : {}),
  };
  // Con --preparar: todo http(s) que no sea local se aborta antes de salir (la sesión del módulo no viaja a otro host).
  // El módulo recibe un browser cuyo newContext() ya deja el bloqueo registrado (ver navegadorProtegido).
  const soloLocal = preparar ? { navegoA: null, bloqueadas: new Map(), avisos: new Set() } : null;
  const protegidos = new WeakSet();
  const context = preparar
    ? await preparar.fn(navegadorProtegido(navegador, soloLocal, protegidos), contextOptions, { colorScheme: esquema.colorScheme })
    : await navegador.newContext(contextOptions);
  if (!context || typeof context.newPage !== 'function') {
    throw new Error(`preparar() del módulo ${preparar?.ruta} tiene que devolver un BrowserContext (algo con newPage)`);
  }
  if (preparar && !protegidos.has(context)) {
    try {
      await context.close?.();
    } catch {
      /* ya no importa: igual se frena */
    }
    throw new Error(`preparar() del módulo ${preparar.ruta} tiene que devolver el contexto que creó con browser.newContext(): este no salió de ahí y el kit no puede garantizar que nada salga de la máquina`);
  }
  try {
    await context.addInitScript(instrumentar);
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() !== 'error' && m.type() !== 'warning') return;
      // Los recursos externos bloqueados ya están contados por host: no se repite su URL completa en la consola.
      if (soloLocal && /ERR_BLOCKED_BY_CLIENT/.test(m.text())) return;
      const l = m.location();
      consola.push({ tipo: m.type(), texto: m.text(), ubicacion: l?.url ? `${l.url}:${l.lineNumber ?? 0}` : '' });
    });
    page.on('pageerror', (e) => consola.push({ tipo: 'pageerror', texto: e.message, ubicacion: '' }));

    const capturar = async (archivo, descripcion, fn) => {
      try {
        await fn(path.join(salida, archivo));
        entradas.push({ archivo, descripcion: `${base}: ${descripcion} · ${url}` });
      } catch (e) {
        avisos.push(`${archivo}: ${primeraLinea(e.message)}`);
      }
    };

    await cargar(page, url, soloLocal);
    const animacionesAlCargar = await page.evaluate(() => (window.__orq && window.__orq.extraer ? document.getAnimations().map(window.__orq.extraer) : []));

    // Secuencia de scroll primero: dispara lo que carga o se revela al bajar.
    const pantallas = await bajarPorPantallas(page, ancho.alto, capturar, `${nombre}-scroll`, 'bajando de a una pantalla, pantalla');

    await capturar(`${nombre}-completa.png`, 'página completa', (p) => page.screenshot({ path: p, fullPage: true }));

    const secciones = await page.evaluate(marcarSecciones, MAX_SECCIONES);
    for (const s of secciones) {
      const etiqueta = slugify(s.etiqueta, 24);
      const archivo = `${nombre}-seccion-${dos(s.n)}-${s.tag}${etiqueta ? `-${etiqueta}` : ''}.png`;
      await capturar(archivo, `sección ${s.n} de ${secciones.length}, <${s.tag}>${s.etiqueta ? ` "${s.etiqueta}"` : ''}`, (p) =>
        page.locator(`[data-orq-seccion="${s.n}"]`).first().screenshot({ path: p, timeout: 10_000 }),
      );
    }

    // Hover y foco de los controles principales, recortados al elemento con margen.
    const controles = await page.evaluate(marcarControles, MAX_CONTROLES);
    const recorte = async (loc, p) => {
      const bb = await loc.boundingBox();
      if (!bb) throw new Error('el elemento no tiene caja');
      const x = Math.max(0, bb.x - MARGEN_PX);
      const y = Math.max(0, bb.y - MARGEN_PX);
      const x2 = Math.min(ancho.ancho, bb.x + bb.width + MARGEN_PX);
      const y2 = Math.min(ancho.alto, bb.y + bb.height + MARGEN_PX);
      if (x2 - x < 1 || y2 - y < 1) throw new Error('el elemento quedó fuera de la pantalla');
      await page.screenshot({ path: p, clip: { x, y, width: x2 - x, height: y2 - y } });
    };
    for (const c of controles) {
      const loc = page.locator(`[data-orq-ctrl="${c.n}"]`).first();
      const corto = slugify(c.etiqueta, 24) || c.tag;
      const quien = `${c.tag === 'a' ? 'enlace' : 'botón'} ${c.n} "${c.etiqueta || c.tag}"`;
      try {
        await loc.scrollIntoViewIfNeeded({ timeout: 3_000 });
        await page.mouse.move(0, 0);
        await loc.hover({ timeout: 3_000 });
        await pausa(300);
        await capturar(`${nombre}-hover-${dos(c.n)}-${corto}.png`, `hover sobre ${quien}`, (p) => recorte(loc, p));
        await page.mouse.move(0, 0);
        await page.keyboard.press('Shift'); // para que cuente como foco de teclado (:focus-visible)
        await loc.focus({ timeout: 3_000 });
        await pausa(200);
        await capturar(`${nombre}-foco-${dos(c.n)}-${corto}.png`, `foco de teclado en ${quien}`, (p) => recorte(loc, p));
        await loc.evaluate((el) => el.blur());
      } catch (e) {
        avisos.push(`${quien}: no se pudo hacer hover o foco (${primeraLinea(e.message)})`);
      }
    }

    // Medidas, con las marcas todavía puestas para leer los colores de las secciones.
    const medida = await page.evaluate(medirPagina);
    await page.evaluate(quitarMarcas);

    // Lo mismo con movimiento reducido, en una página nueva del mismo contexto.
    const reducida = await context.newPage();
    await reducida.emulateMedia({ reducedMotion: 'reduce' });
    await cargar(reducida, url, soloLocal);
    const animacionesReducido = await reducida.evaluate(() => (window.__orq && window.__orq.extraer ? document.getAnimations().map(window.__orq.extraer) : []));
    await bajarPorPantallas(reducida, ancho.alto, capturar, `${nombre}-scroll-reducido`, 'con movimiento reducido, pantalla');
    await reducida.close();

    const videos = [];
    if (video) {
      videos.push([page, `${nombre}-video.webm`, 'video del recorrido']);
    }
    await context.close();
    for (const [pg, archivo, desc] of videos) {
      try {
        await pg.video().saveAs(path.join(salida, archivo));
        entradas.push({ archivo, descripcion: `${base}: ${desc} · ${url}` });
      } catch (e) {
        avisos.push(`${archivo}: ${primeraLinea(e.message)}`);
      }
    }
    if (video) fs.rmSync(dirVideo, { recursive: true, force: true });

    log(`  ${base}: ${entradas.filter((e) => e.archivo.startsWith(`${nombre}-`)).length} archivos${avisos.length ? `, ${avisos.length} avisos` : ''} (${pantallas} pantallas, ${secciones.length} secciones, ${controles.length} controles)`);
    return {
      ancho: ancho.ancho,
      alto: ancho.alto,
      movil: ancho.movil,
      esquema: esquema.nombre,
      animaciones: sinRepetidos([...animacionesAlCargar, ...medida.animaciones]),
      animaciones_movimiento_reducido: sinRepetidos(animacionesReducido),
      fuentes: medida.fuentes,
      colores: medida.colores,
      consola,
      ...(soloLocal ? { requests_externas_bloqueadas: { total: [...soloLocal.bloqueadas.values()].reduce((a, b) => a + b, 0), hosts: Object.fromEntries(soloLocal.bloqueadas) } } : {}),
      lcp_ms: redondear(medida.lcp),
      cls: typeof medida.cls === 'number' ? Math.round(medida.cls * 10_000) / 10_000 : null,
      avisos: [...avisos, ...(soloLocal ? soloLocal.avisos : [])],
    };
  } finally {
    await context.close().catch(() => {});
  }
}

function escribirIndice({ url, salida, descripcion, fecha, entradas, avisos, preparar, combinaciones = {} }) {
  const bloqueadas = new Map();
  for (const c of Object.values(combinaciones)) for (const [h, n] of Object.entries(c.requests_externas_bloqueadas?.hosts ?? {})) bloqueadas.set(h, (bloqueadas.get(h) ?? 0) + n);
  const totalBloqueadas = [...bloqueadas.values()].reduce((a, b) => a + b, 0);
  const lineas = [
    `# Recorrido de ${url}`,
    '',
    `- URL: ${url}`,
    `- Fecha: ${fecha}`,
    `- Navegador: ${descripcion}, headless, contexto nuevo por combinación (sin cookies ni perfil)`,
    `- Carpeta: ${salida}`,
    ...(preparar ? [`- Contexto armado con --preparar: ${preparar} (módulo del proyecto; solo URLs locales)`, `- Requests externas bloqueadas con --preparar (en las cuatro combinaciones): ${totalBloqueadas}${totalBloqueadas ? ` (hosts: ${[...bloqueadas.keys()].join(', ')})` : ''}`] : []),
    '- Medidas: `medidas.json` (animaciones, fuentes, colores computados, consola, LCP y CLS por combinación)',
    '',
  ];
  for (const a of ANCHOS) {
    for (const e of ESQUEMAS) {
      const prefijo = `${a.ancho}-${e.nombre}-`;
      lineas.push(`## ${a.ancho} px, ${e.nombre}${a.movil ? ' (móvil, táctil)' : ''}`, '');
      for (const x of entradas.filter((n) => n.archivo.startsWith(prefijo))) lineas.push(`- \`${x.archivo}\`: ${x.descripcion}`);
      lineas.push('');
    }
  }
  lineas.push('## Otros archivos', '', `- \`medidas.json\`: medidas de ${url} en las cuatro combinaciones`, '');
  if (avisos.length) lineas.push('## Avisos', '', ...avisos.map((a) => `- ${a}`), '');
  fs.writeFileSync(path.join(salida, 'indice.md'), `${lineas.join('\n')}\n`);
}

// Recorre la URL y escribe todo en `salida`. Devuelve { salida, archivos, medidas }.
export async function recorrer({ url, salida, video = false, preparar, root = SCRIPT_ROOT, ahora = new Date(), log = () => {} } = {}) {
  const entrada = validarEntrada({ url, salida, root, ahora });
  const modulo = preparar === undefined || preparar === false ? null : await cargarPreparar({ preparar, url: entrada.url, root });
  const chromium = await cargarPlaywright();
  const { navegador, descripcion } = await lanzarNavegador(chromium);
  const existia = fs.existsSync(entrada.salida);
  fs.mkdirSync(entrada.salida, { recursive: true });
  const entradas = [];
  const combinaciones = {};
  try {
    log(`Recorriendo ${entrada.url} con ${descripcion}`);
    for (const a of ANCHOS) {
      for (const e of ESQUEMAS) {
        combinaciones[`${a.ancho}-${e.nombre}`] = await recorrerCombinacion({ navegador, url: entrada.url, ancho: a, esquema: e, video, salida: entrada.salida, entradas, log, preparar: modulo });
      }
    }
  } catch (e) {
    if (!existia) {
      try {
        fs.rmdirSync(entrada.salida); // solo si quedó vacía
      } catch {
        /* tiene capturas parciales: se dejan */
      }
    }
    throw e;
  } finally {
    await navegador.close().catch(() => {});
  }
  const fecha = new Date(ahora).toISOString();
  const medidas = { url: entrada.url, generado: fecha, navegador: descripcion, ...(modulo ? { preparar: modulo.ruta } : {}), combinaciones };
  fs.writeFileSync(path.join(entrada.salida, 'medidas.json'), `${JSON.stringify(medidas, null, 2)}\n`);
  const avisos = Object.entries(combinaciones).flatMap(([k, c]) => c.avisos.map((a) => `${k}: ${a}`));
  escribirIndice({ url: entrada.url, salida: entrada.salida, descripcion, fecha, entradas, avisos, preparar: modulo?.ruta, combinaciones });
  return { salida: entrada.salida, archivos: entradas, medidas };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    console.log(USO);
    process.exit(0);
  }
  try {
    const r = await recorrer({
      url: typeof args.url === 'string' ? args.url : undefined,
      salida: typeof args.salida === 'string' ? args.salida : undefined,
      video: Boolean(args.video),
      preparar: args.preparar,
      log: console.log,
    });
    console.log(`✓ ${r.archivos.length} archivos en ${path.relative(process.cwd(), r.salida) || r.salida} (empezá por indice.md)`);
  } catch (e) {
    fail(e.message);
  }
}
