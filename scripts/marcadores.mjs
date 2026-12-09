#!/usr/bin/env node
// Marcadores: reemplaza datos personales por {{CLAVE}} antes de mandarle texto a una IA,
// y los vuelve a completar al final, solo dentro de private/.
//
//   node scripts/marcadores.mjs tokenizar private/cv.md            → seguro/cv.md  (sin datos sensibles; --todo tapa también los públicos)
//   node scripts/marcadores.mjs tokenizar private/cv.pdf           → seguro/cv.md  (PDF: si el proyecto tiene scripts/lib/pdf-texto.mjs)
//   node scripts/marcadores.mjs completar seguro/carta.md          → private/salida/carta.md (con datos reales)
//   node scripts/marcadores.mjs verificar [rutas...]                busca datos reales fuera de private/
//   node scripts/marcadores.mjs verificar --staged                  igual, sobre lo que está por commitearse
//   node scripts/marcadores.mjs claves                              lista las claves (nunca los valores)
//   node scripts/marcadores.mjs instalar-hook                       pre-commit que corre "verificar --staged"
//
// Dónde están los datos (el primero que exista): $ORQ_DATOS · <proyecto>/private/datos.yaml · ~/.orq/datos.yaml
// (este último es uno solo para todos los proyectos y vive fuera de cualquier repo). Plantilla: config/datos.plantilla.yaml.
// Dos niveles: "sensibles" (DNI, teléfono, mail, dirección) se tapan al tokenizar y frenan commits;
// "publicos" (nombre, LinkedIn) las IAs pueden verlos y en un commit solo dan aviso. Sin secciones = todo sensible.
// Este script NUNCA imprime un valor personal: solo claves, rutas, líneas y cantidades.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT_ROOT, fail, parseArgs, readText, readYamlFile, rel } from './lib/kit.mjs';

// Ruta de este archivo: "se ejecuta como script" se compara contra él, no contra KIT_ROOT,
// para que funcione desde worktrees y copias temporales (traído de otro proyecto, T-015).
const MARCADORES_SELF = fileURLToPath(import.meta.url);

const args = parseArgs(process.argv.slice(2));
const [cmd, ...rutas] = args._;
const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
const PRIVATE = path.join(root, 'private');
const SEGURO = path.join(root, 'seguro');
const MARCADOR_RE = /\{\{([A-Z0-9_]+)\}\}/g;
const MIN_LARGO = 3;

// ---------- datos ----------

// Qué archivo de datos usar. Devuelve la ruta aunque no exista (para los mensajes), o null si ninguno existe.
export function archivoDatos(raiz = root, home = os.homedir()) {
  const opciones = [process.env.ORQ_DATOS, path.join(raiz, 'private', 'datos.yaml'), path.join(home, '.orq', 'datos.yaml')].filter(Boolean);
  return opciones.find((f) => fs.existsSync(f)) ?? null;
}

const NIVELES = { sensibles: 'sensible', publicos: 'publico' };

// [{ clave, variantes, nivel }]. Formato nuevo: secciones "sensibles:" y "publicos:". Formato viejo: claves sueltas (sensibles).
export function cargarDatos(file = archivoDatos()) {
  if (!file || !fs.existsSync(file)) return null;
  const data = readYamlFile(file) ?? {};
  const nombre = path.basename(file);
  const conSecciones = Object.keys(data).some((k) => k in NIVELES);
  const grupos = conSecciones
    ? Object.entries(data).map(([seccion, valores]) => {
        if (!(seccion in NIVELES)) fail(`${nombre}: sección "${seccion}" desconocida (usá "sensibles:" y "publicos:")`);
        return [NIVELES[seccion], valores ?? {}];
      })
    : [['sensible', data]];
  const claves = [];
  for (const [nivel, valores] of grupos) {
    for (const [clave, valor] of Object.entries(valores)) {
      if (!/^[A-Z0-9_]+$/.test(clave)) fail(`${nombre}: la clave "${clave}" tiene que ser MAYÚSCULAS_CON_GUIONES`);
      const variantes = (Array.isArray(valor) ? valor : [valor]).filter((v) => v != null && String(v).trim() !== '').map((v) => String(v).trim());
      if (!variantes.length) continue;
      for (const v of variantes) {
        if (normalizar(v).texto.length < MIN_LARGO) fail(`${nombre}: un valor de ${clave} es demasiado corto (mínimo ${MIN_LARGO} caracteres)`);
      }
      claves.push({ clave, variantes, nivel });
    }
  }
  return claves;
}

const sensibles = (datos) => datos.filter((d) => d.nivel !== 'publico');

// ---------- búsqueda tolerante a mayúsculas, tildes y espacios ----------

// Devuelve el texto normalizado y, para cada carácter normalizado, su índice en el original.
function normalizar(original) {
  // Se arma en un array: con `texto += …` y `texto.endsWith(' ')` en cada vuelta, V8 aplana el
  // string una y otra vez y un archivo de 1 MB tardaba minutos (O(n²)).
  const partes = [];
  const mapa = [];
  let enEspacio = false;
  for (let i = 0; i < original.length; i++) {
    const c = original[i];
    if (/\s/.test(c)) {
      if (enEspacio) continue;
      enEspacio = true;
      partes.push(' ');
      mapa.push(i);
      continue;
    }
    const n = c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    if (n) enEspacio = false; // un acento suelto no corta una racha de espacios
    for (const ch of n) {
      partes.push(ch);
      mapa.push(i);
    }
  }
  return { texto: partes.join(''), mapa };
}

const esAlnum = (ch) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

// Coincidencias de `valor` en `original` como rangos [inicio, fin) del texto original.
function buscar(original, valor) {
  const { texto, mapa } = normalizar(original);
  const aguja = normalizar(valor).texto.trim();
  const rangos = [];
  if (!aguja) return rangos;
  let desde = 0;
  for (;;) {
    const i = texto.indexOf(aguja, desde);
    if (i === -1) break;
    const j = i + aguja.length;
    // Bordes de palabra: "Ana" no tiene que coincidir dentro de "Banana".
    const bordeIzq = !esAlnum(aguja[0]) || !esAlnum(texto[i - 1]);
    const bordeDer = !esAlnum(aguja.at(-1)) || !esAlnum(texto[j]);
    if (bordeIzq && bordeDer) rangos.push([mapa[i], mapa[j - 1] + 1]);
    desde = i + 1;
  }
  return rangos;
}

// Todas las variantes de todas las claves, de la más larga a la más corta.
function variantesOrdenadas(datos) {
  return datos
    .flatMap(({ clave, variantes }) => variantes.map((v) => ({ clave, valor: v, largo: normalizar(v).texto.length })))
    .sort((a, b) => b.largo - a.largo);
}

export function tokenizar(texto, datos) {
  const conteo = {};
  let out = texto;
  for (const { clave, valor } of variantesOrdenadas(datos)) {
    const rangos = buscar(out, valor);
    for (const [a, b] of rangos.reverse()) out = `${out.slice(0, a)}{{${clave}}}${out.slice(b)}`;
    if (rangos.length) conteo[clave] = (conteo[clave] ?? 0) + rangos.length;
  }
  const s = taparSecretos(out); // las claves de API se tapan siempre, estén o no en los datos
  if (s.n) conteo[MARCADOR_SECRETO] = s.n;
  return { texto: s.texto, conteo };
}

export function completar(texto, datos) {
  const porClave = new Map(datos.map((d) => [d.clave, d.variantes[0]]));
  const conteo = {};
  const desconocidas = new Set();
  const out = texto.replace(MARCADOR_RE, (m, clave) => {
    if (clave === MARCADOR_SECRETO) return m; // una clave de API tapada no se vuelve a poner nunca
    if (!porClave.has(clave)) {
      desconocidas.add(clave);
      return m;
    }
    conteo[clave] = (conteo[clave] ?? 0) + 1;
    return porClave.get(clave);
  });
  return { texto: out, conteo, desconocidas: [...desconocidas] };
}

// Hallazgos: [{ linea, clave }] sin el valor.
export function hallazgos(texto, datos) {
  const encontrados = [];
  const inicios = [0];
  for (let i = 0; i < texto.length; i++) if (texto[i] === '\n') inicios.push(i + 1);
  const lineaDe = (pos) => {
    let lo = 0;
    let hi = inicios.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (inicios[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  // Igual que al tokenizar: una coincidencia larga tapa a las cortas que caen adentro.
  const cubiertos = [];
  for (const { clave, valor } of variantesOrdenadas(datos)) {
    for (const [a, b] of buscar(texto, valor)) {
      if (cubiertos.some(([x, y]) => a < y && b > x)) continue;
      cubiertos.push([a, b]);
      encontrados.push({ linea: lineaDe(a), clave });
    }
  }
  return encontrados.sort((p, q) => p.linea - q.linea);
}

// Pistas genéricas de datos sin marcador (no cubiertos por datos.yaml). Los datos públicos conocidos no cuentan.
function sospechas(texto, datos = []) {
  const out = [];
  const publicos = datos.filter((d) => d.nivel === 'publico');
  let limpio = texto;
  for (const { valor } of variantesOrdenadas(publicos)) {
    for (const [a, b] of buscar(limpio, valor).reverse()) limpio = `${limpio.slice(0, a)}{{PUBLICO}}${limpio.slice(b)}`;
  }
  limpio.split('\n').forEach((l, i) => {
    if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(l.replace(MARCADOR_RE, ''))) out.push({ linea: i + 1, tipo: 'email' });
    if (numerosSospechosos(l.replace(MARCADOR_RE, ' ')).length) out.push({ linea: i + 1, tipo: 'teléfono o documento' });
    if (/linkedin\.com\/in\//i.test(l)) out.push({ linea: i + 1, tipo: 'perfil de LinkedIn' });
  });
  return out;
}

// Números que parecen teléfono o documento. Cada número se juzga solo (antes, una fecha en la línea la descartaba entera).
// No cuentan: los pegados a letras, rutas, "=" o "_" (hashes, ids, parámetros), fechas, timestamps de 14 dígitos
// (migraciones) y versiones con puntos. Un DNI con puntos (40.123.456) sí cuenta.
export function numerosSospechosos(linea) {
  const out = [];
  for (const m of linea.matchAll(/(?<![\w\\/=.:#+-])\+?\d[\d\s().-]{6,}\d(?![\w\\/.:-])/g)) {
    const n = m[0].trim();
    const digitos = n.replace(/\D/g, '');
    if (digitos.length < 8 || digitos.length > 15) continue;
    if (/\d{4}-\d{2}-\d{2}/.test(n) || /^\d{2}[/-]\d{2}[/-]\d{4}/.test(n)) continue; // fechas
    if (/\.\./.test(n)) continue; // rango (líneas 2188..2345)
    if (/^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{4}(\d{2})?$/.test(n)) continue; // timestamp AAAAMMDDhhmm[ss] (migraciones)
    if (/^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(n)) continue; // fecha AAAAMMDD
    if (/^\d+(\.\d+){2,}$/.test(n) && !/^\d{1,2}\.\d{3}\.\d{3}$/.test(n)) continue; // versión (no un DNI con puntos)
    out.push(n);
  }
  return out;
}

// ---------- claves de API ----------
// Se tapan SIEMPRE al tokenizar, aunque no estén en los datos, como {{CLAVE_API}} (no se completan nunca),
// y el pre-commit las frena. Aceptan "_" escapado por Markdown ("gsk\_…"). El JWT solo avisa en verificar:
// la clave anon de Supabase es un JWT público por diseño (con --estricto también frena).
const ESC = '\\\\?_';
export const SECRETOS = [
  { tipo: 'Groq', re: new RegExp(`gsk${ESC}[A-Za-z0-9]{20,}`, 'g') },
  { tipo: 'OpenAI o Anthropic', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g },
  { tipo: 'Supabase secreta', re: new RegExp(`sb${ESC}secret${ESC}[A-Za-z0-9_-]{10,}`, 'g') },
  { tipo: 'GitHub', re: new RegExp(`\\b(?:gh[pousr]${ESC}[A-Za-z0-9]{30,}|github${ESC}pat${ESC}[A-Za-z0-9_]{30,})`, 'g') },
  { tipo: 'AWS', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { tipo: 'Google', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { tipo: 'Stripe', re: new RegExp(`\\b[sr]k${ESC}(?:live|test)${ESC}[0-9A-Za-z]{20,}`, 'g') },
  { tipo: 'Slack', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { tipo: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, soloAviso: true },
];
export const MARCADOR_SECRETO = 'CLAVE_API';

export function taparSecretos(texto) {
  let n = 0;
  let out = texto;
  for (const { re } of SECRETOS) out = out.replace(re, () => (n++, `{{${MARCADOR_SECRETO}}}`));
  return { texto: out, n };
}

// [{ linea, tipo, soloAviso }] sin el valor.
export function secretosEn(texto) {
  const out = [];
  texto.split('\n').forEach((l, i) => {
    for (const { tipo, re, soloAviso } of SECRETOS) if (l.match(re)) out.push({ linea: i + 1, tipo, soloAviso: Boolean(soloAviso) });
  });
  return out;
}

// ---------- archivos ----------

const dentroDe = (dir, file) => {
  const r = path.relative(dir, file);
  return r && !r.startsWith('..') && !path.isAbsolute(r);
};

function resumen(conteo) {
  const partes = Object.entries(conteo).map(([k, n]) => `${k}×${n}`);
  return partes.length ? partes.join(', ') : 'ningún dato encontrado';
}

function esBinario(buf) {
  return buf.subarray(0, 8000).includes(0);
}

function listarRepo(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'private'].includes(entry.name) && dir === root) continue;
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listarRepo(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function requireDatos() {
  const datos = cargarDatos();
  if (!datos) fail('no encontré tus datos: copiá config/datos.plantilla.yaml a ~/.orq/datos.yaml (uno solo para todos los proyectos) y completalo.');
  if (!datos.length) fail(`${archivoDatos()} no tiene ningún valor cargado.`);
  return datos;
}

const COMANDOS = {
  async tokenizar() {
    const datos = requireDatos();
    if (!rutas[0]) fail('uso: marcadores.mjs tokenizar <archivo> [--salida <ruta>]');
    const entrada = path.resolve(rutas[0]);
    const esPdf = entrada.toLowerCase().endsWith('.pdf');
    const porDefecto = path.join(SEGURO, esPdf ? `${path.basename(entrada).slice(0, -4)}.md` : path.basename(entrada));
    const salida = path.resolve(typeof args.salida === 'string' ? args.salida : porDefecto);
    if (dentroDe(PRIVATE, salida)) fail('la salida tokenizada no va en private/: usá seguro/ (o --salida fuera de private/)');
    // Por defecto solo se tapan los sensibles: los públicos las IAs pueden verlos. --todo tapa también los públicos.
    // PDF: solo si el proyecto tiene scripts/lib/pdf-texto.mjs (necesita pdfjs-dist; lo trae el otro proyecto).
    let original;
    if (esPdf) {
      let lib;
      try {
        lib = await import('./lib/pdf-texto.mjs');
      } catch {
        fail('para tokenizar un PDF este proyecto necesita scripts/lib/pdf-texto.mjs y pdfjs-dist; si no, pasá el texto a un .md');
      }
      original = await lib.leerTextoEntrada(entrada);
    } else original = readText(entrada);
    const { texto, conteo } = tokenizar(original, args.todo ? datos : sensibles(datos));
    fs.mkdirSync(path.dirname(salida), { recursive: true });
    fs.writeFileSync(salida, texto, 'utf8');
    console.log(`✓ ${rel(root, salida)}: ${resumen(conteo)}${args.todo ? '' : ' (los datos públicos quedan a la vista; --todo los tapa)'}`);
    const dudas = sospechas(texto, datos);
    for (const d of dudas) console.log(`  ? línea ${d.linea}: posible ${d.tipo} sin marcador (agregalo a tus datos)`);
    if (dudas.length) process.exitCode = 2;
  },

  completar() {
    const datos = requireDatos();
    if (!rutas[0]) fail('uso: marcadores.mjs completar <archivo> [--salida private/...]');
    const entrada = path.resolve(rutas[0]);
    const salida = path.resolve(typeof args.salida === 'string' ? args.salida : path.join(PRIVATE, 'salida', path.basename(entrada)));
    if (!dentroDe(PRIVATE, salida)) fail('el texto completado tiene datos reales: la salida tiene que quedar dentro de private/');
    const { texto, conteo, desconocidas } = completar(readText(entrada), datos);
    if (desconocidas.length) fail(`marcadores sin valor en tus datos: ${desconocidas.map((k) => `{{${k}}}`).join(', ')}`);
    fs.mkdirSync(path.dirname(salida), { recursive: true });
    fs.writeFileSync(salida, texto, 'utf8');
    console.log(`✓ ${rel(root, salida)}: ${resumen(conteo)}  ← revisalo vos; las IAs no leen private/`);
  },

  verificar() {
    const datos = cargarDatos();
    if (!datos?.length) {
      console.log('· sin datos personales cargados (~/.orq/datos.yaml o private/datos.yaml): no hay nada para verificar');
      return;
    }
    let archivos;
    let leer = (f) => fs.readFileSync(f);
    if (args.staged) {
      const salida = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], { cwd: root, encoding: 'utf8' });
      archivos = salida.split('\0').filter(Boolean).map((f) => path.join(root, f));
      leer = (f) => execFileSync('git', ['show', `:${rel(root, f)}`], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
    } else {
      archivos = rutas.length ? rutas.map((r) => path.resolve(r)) : listarRepo(root);
    }
    let total = 0;
    let avisos = 0;
    for (const f of archivos) {
      if (dentroDe(PRIVATE, f) && !f.endsWith(`${path.sep}README.md`) && !f.endsWith('datos.plantilla.yaml')) continue;
      let buf;
      try {
        buf = leer(f);
      } catch {
        continue;
      }
      if (buf.length > 5 * 1024 * 1024 || esBinario(buf)) continue;
      for (const s of secretosEn(buf.toString('utf8'))) {
        if (s.soloAviso && !args.estricto) {
          console.log(`· ${rel(root, f)}:${s.linea} posible ${s.tipo} (solo aviso)`);
          avisos++;
        } else {
          console.log(`✗ ${rel(root, f)}:${s.linea} posible clave de API (${s.tipo})`);
          total++;
        }
      }
      const nivelDe = new Map(datos.map((d) => [d.clave, d.nivel]));
      for (const h of hallazgos(buf.toString('utf8'), datos)) {
        // Los públicos solo avisan, salvo con --estricto (por ejemplo, antes de publicar algo de verdad).
        if (nivelDe.get(h.clave) === 'publico' && !args.estricto) {
          console.log(`· ${rel(root, f)}:${h.linea} contiene ${h.clave} (público: solo aviso)`);
          avisos++;
          continue;
        }
        console.log(`✗ ${rel(root, f)}:${h.linea} contiene ${h.clave}`);
        total++;
      }
    }
    if (total) {
      console.error(`\n${total} dato(s) personal(es) sensibles fuera de private/. Reemplazalos con {{CLAVE}} (marcadores.mjs tokenizar) antes de seguir.`);
      process.exit(1);
    }
    console.log(`✓ ${archivos.length} archivo(s) revisados: ningún dato sensible fuera de private/${avisos ? ` · ${avisos} aviso(s) de datos públicos` : ''}`);
  },

  claves() {
    const datos = cargarDatos();
    if (!datos) fail('no encontré tus datos (~/.orq/datos.yaml o private/datos.yaml)');
    console.log(`archivo: ${archivoDatos()}`);
    for (const { clave, variantes, nivel } of datos) console.log(`{{${clave}}}  ${nivel} · ${variantes.length} variante${variantes.length === 1 ? '' : 's'}`);
  },

  'instalar-hook'() {
    const hook = path.join(root, '.git', 'hooks', 'pre-commit');
    const linea = 'node scripts/marcadores.mjs verificar --staged || exit 1';
    if (!fs.existsSync(path.join(root, '.git'))) fail('esto no es un repo git');
    if (fs.existsSync(hook)) {
      const actual = fs.readFileSync(hook, 'utf8');
      if (actual.includes(linea)) return console.log('✓ el hook pre-commit ya estaba instalado');
      fs.appendFileSync(hook, `\n# orchestrator-kit: frena commits con datos personales\n${linea}\n`);
    } else {
      fs.writeFileSync(hook, `#!/bin/sh\n# orchestrator-kit: frena commits con datos personales\n${linea}\n`, { mode: 0o755 });
    }
    console.log(`✓ ${rel(root, hook)}: cada commit verifica que no haya datos personales sensibles`);
  },
};

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(MARCADORES_SELF)) {
  const fn = COMANDOS[cmd];
  if (!fn) fail(`uso: node scripts/marcadores.mjs ${Object.keys(COMANDOS).join('|')} … (ver el encabezado del script)`);
  Promise.resolve()
    .then(() => fn())
    .catch((err) => fail(err && typeof err === 'object' && 'message' in err ? String(err.message) : err));
}
