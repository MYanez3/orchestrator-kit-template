#!/usr/bin/env node
// Pasa los cambios del kit a los proyectos sin pisar lo que cada proyecto cambió por su cuenta. No usa IA.
//
//   node scripts/sincronizar.mjs                  muestra qué haría en cada proyecto de config/proyectos.yaml
//   node scripts/sincronizar.mjs --a ../MiApp     solo ese proyecto
//   node scripts/sincronizar.mjs --aplicar        lo hace (después: npm test en el proyecto y commit)
//   node scripts/sincronizar.mjs --commit "Kit: …" aplica, corre los tests de cada proyecto y, si pasan, commitea
//                                                 exactamente los archivos que escribió (T-029)
//
// Por archivo del kit (scripts/lib/entradas-kit.mjs):
//   nuevo       el proyecto no lo tiene → se copia
//   actualizar  el proyecto tiene una versión vieja del kit, sin cambios propios → se reemplaza
//   fusionar    el proyecto tiene cambios propios que no chocan con los del kit → se combinan (git merge-file)
//   a-mano      el proyecto y el kit cambiaron lo mismo → no se toca; se avisa
// Skills: solo se actualizan las que el proyecto ya tiene (cada uno instala las suyas); skills-lock.json no se toca.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { leerRegistro } from './estado-global.mjs';
import { esDelKit } from './lib/entradas-kit.mjs';
import { KIT_ROOT, parseArgs, readYamlFile } from './lib/kit.mjs';

const CARPETAS_DE_SKILLS = /^(\.claude|\.agents)\/(skills|references)\/([^/]+)/;

function git(cwd, args, opts = {}) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, maxBuffer: 256 * 1024 * 1024, timeout: 5 * 60_000, ...opts });
  if (r.status !== 0 && !opts.permitirFalla) throw new Error(`git ${args.join(' ')}: ${String(r.stderr ?? '').trim()}`);
  return r;
}

const esTexto = (buf) => !buf.includes(0);
// Como lo guarda git (finales de línea LF), para comparar con los blobs del kit.
const normalizar = (buf) => (esTexto(buf) ? Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : buf);
const blobId = (buf) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

// Archivos del kit en HEAD: { ruta → blob }.
function archivosDelKit(kit) {
  const out = new Map();
  const r = git(kit, ['ls-tree', '-r', '-z', 'HEAD'], { encoding: 'utf8' });
  for (const e of r.stdout.split('\0').filter(Boolean)) {
    const [meta, ruta] = e.split('\t');
    const [, tipo, blob] = meta.split(' ');
    if (tipo === 'blob' && esDelKit(ruta)) out.set(ruta, blob);
  }
  return out;
}

// Todas las versiones que tuvo cada archivo del kit: { ruta → Set(blob) }.
function historialDelKit(kit) {
  const out = new Map();
  const r = git(kit, ['log', '--raw', '--no-abbrev', '--no-renames', '--format=', 'HEAD'], { encoding: 'utf8' });
  for (const linea of r.stdout.split('\n')) {
    const m = linea.match(/^:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) \w+\t(.+)$/);
    if (!m) continue;
    const set = out.get(m[3]) ?? new Set();
    for (const b of [m[1], m[2]]) if (!/^0+$/.test(b)) set.add(b);
    out.set(m[3], set);
  }
  return out;
}

const contenidoBlob = (kit, blob) => git(kit, ['cat-file', '-p', blob]).stdout;

// Lo propio del proyecto + lo nuevo del kit, tomando como base la versión del kit más parecida a la del proyecto.
function fusionar(kit, versiones, actual, delKit) {
  const lineasActual = new Set(actual.toString('utf8').split('\n'));
  let base = null;
  let mejor = -1;
  for (const b of versiones) {
    const c = contenidoBlob(kit, b);
    const comunes = c.toString('utf8').split('\n').filter((l) => lineasActual.has(l)).length;
    if (comunes > mejor) [base, mejor] = [c, comunes];
  }
  if (!base) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-merge-'));
  try {
    const [a, b, c] = ['proyecto', 'base', 'kit'].map((n) => path.join(tmp, n));
    fs.writeFileSync(a, actual);
    fs.writeFileSync(b, base);
    fs.writeFileSync(c, delKit);
    const r = spawnSync('git', ['merge-file', '-p', a, b, c], { maxBuffer: 64 * 1024 * 1024 });
    return r.status === 0 ? r.stdout : null; // >0: conflictos · <0: error
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export function planSincronizar(kit, proy) {
  const items = [];
  const omitidas = [];
  let iguales = 0;
  const historial = historialDelKit(kit);
  for (const [ruta, blob] of archivosDelKit(kit)) {
    if (ruta === 'skills-lock.json') {
      omitidas.push(ruta);
      continue;
    }
    const enSkills = ruta.match(CARPETAS_DE_SKILLS);
    const destino = path.join(proy, ruta);
    if (enSkills) {
      // skills: la carpeta de la skill; references: el archivo. Si el proyecto no lo tiene, no se agrega.
      const tiene = enSkills[2] === 'skills' ? fs.existsSync(path.join(proy, enSkills[1], 'skills', enSkills[3])) : fs.existsSync(destino);
      if (!tiene) {
        omitidas.push(ruta);
        continue;
      }
    }
    if (!fs.existsSync(destino)) {
      items.push({ ruta, accion: 'nuevo', blob });
      continue;
    }
    const actual = normalizar(fs.readFileSync(destino));
    const id = blobId(actual);
    if (id === blob) {
      iguales++;
      continue;
    }
    const versiones = historial.get(ruta) ?? new Set([blob]);
    if (versiones.has(id)) {
      items.push({ ruta, accion: 'actualizar', blob });
      continue;
    }
    const delKit = contenidoBlob(kit, blob);
    const combinado = esTexto(actual) && esTexto(delKit) ? fusionar(kit, versiones, actual, delKit) : null;
    if (combinado && blobId(combinado) === id) {
      iguales++; // el proyecto ya tiene todo lo del kit, más lo suyo
      continue;
    }
    items.push(combinado ? { ruta, accion: 'fusionar', contenido: combinado } : { ruta, accion: 'a-mano' });
  }
  const orden = { nuevo: 0, actualizar: 1, fusionar: 2, 'a-mano': 3 };
  items.sort((a, b) => orden[a.accion] - orden[b.accion] || a.ruta.localeCompare(b.ruta));
  return { kit, items, iguales, omitidas };
}

// Escribe nuevo, actualizar y fusionar. Respeta los finales de línea que ya tenía cada archivo del proyecto.
export function aplicarPlan(proy, plan) {
  const hechos = [];
  for (const it of plan.items) {
    if (it.accion === 'a-mano') continue;
    const destino = path.join(proy, it.ruta);
    let buf = it.contenido ?? contenidoBlob(plan.kit, it.blob);
    const crlf = fs.existsSync(destino) && fs.readFileSync(destino).includes('\r\n');
    if (crlf && esTexto(buf)) buf = Buffer.from(buf.toString('utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, buf);
    hechos.push(it.ruta);
  }
  return hechos;
}

// Commitea en el proyecto exactamente los archivos que escribió aplicarPlan, y solo si pasan sus tests (T-029).
// Nunca filtra por carpeta: un archivo propio sin trackear en docs/ o scripts/ no es del kit aunque esté ahí.
export function commitearSincronizacion(proy, archivos, mensaje) {
  if (!archivos.length) return { commit: false, motivo: 'nada para commitear' };
  const cfgFile = path.join(proy, 'config', 'despacho.yaml');
  const tests = (fs.existsSync(cfgFile) ? String(readYamlFile(cfgFile)?.comando_tests ?? '') : '').trim() || 'npm test';
  // Sin pipes y con tope: un proceso que quede vivo con la salida no deja esperando (K-004).
  const logFile = path.join(proy, 'logs', 'sincronizar-tests.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const fd = fs.openSync(logFile, 'w');
  let t;
  try {
    t = spawnSync(tests, { cwd: proy, shell: true, stdio: ['ignore', fd, fd], timeout: 30 * 60_000, windowsHide: true, env: { ...process.env, ORQ_ROOT: '' } });
  } finally {
    fs.closeSync(fd);
  }
  if (t.status !== 0) return { commit: false, motivo: `fallan los tests del proyecto (${tests}); ver logs/sincronizar-tests.log. Los archivos quedaron escritos sin commitear` };
  git(proy, ['add', '--', ...archivos]);
  const c = git(proy, ['commit', '-q', '-m', mensaje, '--', ...archivos], { encoding: 'utf8', permitirFalla: true });
  if (c.status !== 0) return { commit: false, motivo: `git commit falló: ${String(c.stderr || c.stdout).trim().split('\n')[0]}` };
  return { commit: true, archivos: archivos.length };
}

const ETIQUETA = { nuevo: 'nuevo     ', actualizar: 'actualizar', fusionar: 'fusionar  ', 'a-mano': 'A MANO    ' };

const esMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (esMain) {
  const args = parseArgs(process.argv.slice(2));
  const kit = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
  const sucios = git(kit, ['status', '--porcelain'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map((l) => l.slice(3)).filter(esDelKit);
  if (sucios.length) console.log(`! El kit tiene cambios sin commitear que no se pasan (se usa lo commiteado): ${sucios.join(', ')}`);
  const proyectos = typeof args.a === 'string'
    ? [{ nombre: path.basename(path.resolve(args.a)), abs: path.resolve(args.a) }]
    : leerRegistro(kit).filter((p) => p.ruta !== '.').map((p) => ({ nombre: p.nombre, abs: path.resolve(kit, p.ruta) }));
  let pendientes = 0;
  const aplicar = Boolean(args.aplicar) || typeof args.commit === 'string'; // --commit implica --aplicar
  for (const { nombre, abs } of proyectos) {
    if (!fs.existsSync(abs)) {
      console.log(`\n== ${nombre}: no existe ${abs}`);
      continue;
    }
    const plan = planSincronizar(kit, abs);
    console.log(`\n== ${nombre} (${abs})`);
    for (const it of plan.items) console.log(`  ${ETIQUETA[it.accion]} ${it.ruta}`);
    const aMano = plan.items.filter((i) => i.accion === 'a-mano');
    console.log(`  ${plan.iguales} iguales · ${plan.omitidas.length} omitidos (skills que no tiene y skills-lock.json)${plan.items.length ? '' : ' · nada para hacer'}`);
    if (aplicar) {
      const hechos = aplicarPlan(abs, plan);
      if (hechos.length && typeof args.commit === 'string') {
        const c = commitearSincronizacion(abs, hechos, args.commit);
        console.log(c.commit ? `  ✓ ${hechos.length} archivo(s) escritos, tests en verde y commit con solo esos archivos` : `  ✗ ${hechos.length} archivo(s) escritos sin commitear: ${c.motivo}`);
      } else if (hechos.length) console.log(`  ✓ ${hechos.length} archivo(s) escritos. Siguiente: npm test en el proyecto y commit de esos archivos (o usá --commit "<mensaje>").`);
    } else pendientes += plan.items.length - aMano.length;
    if (aMano.length) console.log(`  ! ${aMano.length} a mano: el proyecto y el kit cambiaron lo mismo. Compará con git diff --no-index`);
  }
  if (!aplicar && pendientes) console.log('\n→ node scripts/sincronizar.mjs --commit "Kit: <qué cambió>"   (aplica, corre los tests de cada proyecto y commitea solo lo escrito)');
}
