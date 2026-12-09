#!/usr/bin/env node
// Repos remotos del proyecto: chequea git y GitHub CLI, y registra los repos en config/proyecto.yaml (campo repos).
//
//   node scripts/remotos.mjs chequear                         git, gh y sesión de gh (instalar y `gh auth login` los hace el humano)
//   node scripts/remotos.mjs listar                           repos registrados y remotos de git
//   node scripts/remotos.mjs registrar --url https://github.com/<dueño>/<repo> --rol origen   anota un repo que ya existe
//   node scripts/remotos.mjs crear --nombre <repo> [--rol principal]                          muestra qué haría (no crea nada)
//   node scripts/remotos.mjs crear --nombre <repo> --confirmado                               crea el repo PRIVADO (con OK explícito del humano)
//
// Crear un repo toca la cuenta del humano (regla 2 de AGENTS.md): sin --confirmado no se hace. Siempre privado.
// El push no lo hace este script: es otra confirmación. ORQ_GH reemplaza el comando gh (tests).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KIT_ROOT, fail, parseArgs, readYamlFile } from './lib/kit.mjs';
import { formatScalar } from './lib/yaml-lite.mjs';
import { ROLES, validarRepo } from './lib/repos.mjs';

export { ROLES, validarRepo };

export function instruccionesGh(plataforma = process.platform) {
  if (plataforma === 'win32') return 'winget install --id GitHub.cli -e';
  if (plataforma === 'darwin') return 'brew install gh';
  return 'ver https://github.com/cli/cli#installation';
}

// gh del PATH; si no está (una sesión abierta antes de instalarlo no ve el PATH nuevo), donde lo deja winget.
function ejecutableGh() {
  if (process.env.ORQ_GH) return process.env.ORQ_GH;
  const enPath = spawnSync('gh', ['--version'], { encoding: 'utf8' });
  if (enPath.status === 0) return 'gh';
  const winget = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'GitHub CLI', 'gh.exe');
  return process.platform === 'win32' && fs.existsSync(winget) ? winget : 'gh';
}

function gh(args, opciones = {}) {
  const exe = ejecutableGh();
  const [cmd, pre] = /\.(mjs|js)$/.test(exe) ? [process.execPath, [exe]] : [exe, []];
  return spawnSync(cmd, [...pre, ...args], { encoding: 'utf8', ...opciones });
}

export function chequear() {
  const out = [];
  const git = spawnSync('git', ['--version'], { encoding: 'utf8' });
  out.push(git.status === 0 ? { ok: true, que: 'git', detalle: git.stdout.trim() } : { ok: false, que: 'git', detalle: 'no está instalado' });
  const version = gh(['--version']);
  if (version.status !== 0 || version.error) {
    out.push({ ok: false, que: 'gh', detalle: `no está instalado. Instalalo vos: ${instruccionesGh()}` });
    return out;
  }
  out.push({ ok: true, que: 'gh', detalle: version.stdout.split('\n')[0].trim() });
  const sesion = gh(['auth', 'status']);
  out.push(sesion.status === 0
    ? { ok: true, que: 'sesión de gh', detalle: 'iniciada' }
    : { ok: false, que: 'sesión de gh', detalle: 'sin iniciar. Iniciala vos con: gh auth login (las IAs no inician sesión)' });
  return out;
}

// ---------- config/proyecto.yaml → repos ----------

// Agrega un repo al campo repos sin reescribir el resto del archivo (conserva comentarios).
export function registrarRepo(root, repo) {
  const errores = validarRepo(repo);
  if (errores.length) throw new Error(errores.join('; '));
  const file = path.join(root, 'config', 'proyecto.yaml');
  const actual = fs.existsSync(file) ? readYamlFile(file) ?? {} : {};
  const url = repo.url.replace(/\.git$|\/$/g, '');
  if ((actual.repos ?? []).some((r) => String(r.url).replace(/\.git$|\/$/g, '') === url)) return false;
  const texto = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const nl = texto.includes('\r\n') ? '\r\n' : '\n';
  const item = [`  - url: ${formatScalar(url)}`, `    rol: ${repo.rol}`, `    visibilidad: ${repo.visibilidad}`];
  const lineas = texto.replace(/\r\n/g, '\n').replace(/\n*$/, '').split('\n');
  const i = lineas.findIndex((l) => /^repos:/.test(l));
  if (i === -1) lineas.push('repos:', ...item);
  else if (/^repos:\s*\[\]\s*(#.*)?$/.test(lineas[i])) lineas.splice(i, 1, 'repos:', ...item);
  else {
    let fin = i + 1;
    while (fin < lineas.length && (/^\s+\S/.test(lineas[fin]) || lineas[fin].trim() === '')) fin++;
    lineas.splice(fin, 0, ...item);
  }
  fs.writeFileSync(file, `${lineas.join(nl)}${nl}`, 'utf8');
  return true;
}

function remotosGit(root) {
  const r = spawnSync('git', ['remote', '-v'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? [...new Set(r.stdout.split('\n').filter(Boolean).map((l) => l.split(/\s+/).slice(0, 2).join(' ')))] : [];
}

// ---------- CLI ----------

const esMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (esMain) {
  const args = parseArgs(process.argv.slice(2));
  const root = args.root ? path.resolve(String(args.root)) : KIT_ROOT;
  const [cmd] = args._;
  if (cmd === 'chequear') {
    const r = chequear();
    for (const c of r) console.log(`${c.ok ? '✓' : '✗'} ${c.que}: ${c.detalle}`);
    if (r.some((c) => !c.ok)) process.exitCode = 1;
  } else if (cmd === 'listar') {
    const repos = (fs.existsSync(path.join(root, 'config', 'proyecto.yaml')) ? readYamlFile(path.join(root, 'config', 'proyecto.yaml'))?.repos : null) ?? [];
    console.log(repos.length ? repos.map((r) => `· ${r.rol} · ${r.visibilidad} · ${r.url}`).join('\n') : '· sin repos registrados en config/proyecto.yaml');
    const git = remotosGit(root);
    console.log(git.length ? `remotos de git:\n${git.map((g) => `  ${g}`).join('\n')}` : 'remotos de git: ninguno');
  } else if (cmd === 'registrar') {
    try {
      const ok = registrarRepo(root, { url: String(args.url ?? ''), rol: String(args.rol ?? 'otro'), visibilidad: String(args.visibilidad ?? 'privado') });
      console.log(ok ? '✓ registrado en config/proyecto.yaml' : '· ya estaba registrado');
    } catch (e) {
      fail(e.message);
    }
  } else if (cmd === 'crear') {
    const nombre = typeof args.nombre === 'string' ? args.nombre : fail('falta --nombre <repo> (o <dueño>/<repo>)');
    const rol = typeof args.rol === 'string' ? args.rol : 'principal';
    if (!ROLES.includes(rol)) fail(`rol inválido: ${rol}`);
    const crear = ['repo', 'create', nombre, '--private', ...(rol === 'principal' ? ['--source', root, '--remote', 'origin'] : [])];
    if (!args.confirmado) {
      console.log(`Crearía un repo PRIVADO en GitHub (toca la cuenta del humano):\n  gh ${crear.join(' ')}\nCon su OK explícito: node scripts/remotos.mjs crear --nombre ${nombre}${rol !== 'principal' ? ` --rol ${rol}` : ''} --confirmado`);
      process.exit(2);
    }
    const c = chequear().filter((x) => x.que !== 'git' && !x.ok);
    if (c.length) fail(c.map((x) => `${x.que}: ${x.detalle}`).join('\n'));
    const r = gh(crear, { cwd: root });
    if (r.status !== 0) fail(`gh repo create falló: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
    const vista = gh(['repo', 'view', nombre, '--json', 'url'], { cwd: root });
    let url;
    try {
      url = JSON.parse(vista.stdout).url;
    } catch {
      fail('se creó el repo, pero no pude leer su URL: registralo con remotos.mjs registrar');
    }
    registrarRepo(root, { url, rol, visibilidad: 'privado' });
    console.log(`✓ repo privado creado y registrado: ${url}${rol === 'principal' ? '\n  remoto "origin" agregado. El push lo aprueba el humano aparte.' : ''}`);
  } else {
    fail('uso: node scripts/remotos.mjs chequear | listar | registrar --url … --rol … | crear --nombre … [--confirmado]');
  }
}
