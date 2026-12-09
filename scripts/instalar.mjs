// Wizard de instalación: deja el kit listo para alguien que lo acaba de bajar.
//
//   npm run instalar                     interactivo (pregunta cada paso)
//   node scripts/instalar.mjs --si       sin preguntas, con las respuestas por defecto
//     --plan-claude-code Pro --plan-codex Plus --plan-cursor Pro   planes de cada herramienta
//     --proyecto ../mi-app --nombre "Mi App"                       primer proyecto
//     --sin-datos   no crea ~/.orq/datos.yaml        --sin-git   no inicia git ni el hook de privacidad
//     --npm         corre npm install (solo hace falta para npm run recorrer)
//
// Pasos: requisitos (Node, git) → herramientas (Claude Code, Codex, Cursor) → planes en config/ai-budget.yaml →
// datos personales (plantilla en ~/.orq) → git y hook de privacidad → primer proyecto (scaffold) → qué sigue.
// Nunca pide ni guarda contraseñas o claves: los datos personales los completa el humano en su archivo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { columnasPara, logoAscii, modoColor } from './lib/logo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HERRAMIENTAS = [
  { id: 'claude-code', nombre: 'Claude Code', planes: 'Pro, Max' },
  { id: 'codex', nombre: 'Codex (ChatGPT)', planes: 'Plus, Pro' },
  { id: 'cursor', nombre: 'Cursor', planes: 'Pro, Pro+' },
];

// ---------- arte ----------

// Letras de 3 líneas con caracteres de caja (estilo "Calvin S").
const LETRAS = {
  O: ['╔═╗', '║ ║', '╚═╝'], R: ['╦═╗', '╠╦╝', '╩╚═'], C: ['╔═╗', '║  ', '╚═╝'], H: ['╦ ╦', '╠═╣', '╩ ╩'],
  E: ['╔═╗', '║╣ ', '╚═╝'], S: ['╔═╗', '╚═╗', '╚═╝'], T: ['╔╦╗', ' ║ ', ' ╩ '], A: ['╔═╗', '╠═╣', '╩ ╩'],
  K: ['╦╔═', '╠╩╗', '╩ ╩'], I: ['╦', '║', '╩'], ' ': ['  ', '  ', '  '],
};

// El avatar del autor en ASCII a color, armado para esta terminal (scripts/lib/logo.mjs).
// color: 'truecolor' | '256' | false. columnas: por defecto, lo que entra en la terminal.
export function logo(color = modoColor(), columnas = columnasPara(process.stdout.columns || 80, process.stdout.rows || 40)) {
  return logoAscii({ columnas, color: color || null });
}

// Corre cada línea a la derecha para centrar un bloque de `ancho` columnas en `total`.
const correr = (texto, ancho, total) => texto.split('\n').map((l) => ' '.repeat(Math.max(0, Math.floor((total - ancho) / 2))) + l).join('\n');

export function banner(color = true) {
  const filas = [0, 1, 2].map((i) => [...'ORCHESTRATOR KIT'].map((l) => LETRAS[l][i]).join(''));
  const ancho = filas[0].length;
  // Degradé cian → violeta, columna por columna (256 colores).
  const paleta = [51, 45, 39, 33, 63, 99, 135, 171];
  const pintar = (fila) => (color ? [...fila].map((ch, x) => `\x1b[38;5;${paleta[Math.floor((x / ancho) * paleta.length)]}m${ch}`).join('') + '\x1b[0m' : fila);
  const sub = 'Claude Code · Codex · Cursor, orquestadas desde archivos';
  const w = Math.max(ancho, sub.length);
  const marco = '─'.repeat(w + 4);
  const centrar = (t, largo, pintado = t) => `${' '.repeat(Math.floor((w - largo) / 2))}${pintado}${' '.repeat(Math.ceil((w - largo) / 2))}`;
  return [
    `┌${marco}┐`,
    ...filas.map((f) => `│  ${centrar(f, ancho, pintar(f))}  │`),
    `│  ${' '.repeat(w)}  │`,
    `│  ${centrar(sub, sub.length)}  │`,
    `└${marco}┘`,
  ].join('\n');
}

// ---------- presupuesto ----------

// Cambia `plan:` dentro del bloque de esa herramienta en config/ai-budget.yaml (formato del kit, 2 espacios).
export function ponerPlan(texto, herramienta, plan) {
  const lineas = texto.split('\n');
  const ini = lineas.findIndex((l) => l === `  ${herramienta}:`);
  if (ini < 0) return texto;
  for (let i = ini + 1; i < lineas.length && !/^ {2}\S/.test(lineas[i]); i++) {
    if (/^ {4}plan:/.test(lineas[i])) {
      lineas[i] = `    plan: ${plan}`;
      return lineas.join('\n');
    }
  }
  return texto;
}

// ---------- terminal ----------

const conColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const c = (cod) => (t) => (conColor ? `\x1b[${cod}m${t}\x1b[0m` : t);
const gris = c('90');
const verde = c('32');
const amarillo = c('33');
const negrita = c('1');
const cian = c('36');
const ok = (t) => console.log(`  ${verde('✓')} ${t}`);
const falta = (t) => console.log(`  ${amarillo('·')} ${t}`);
const paso = (n, total, t) => console.log(`\n${cian(`[${n}/${total}]`)} ${negrita(t)}`);

// En Windows, por cmd.exe: así se encuentran también los .cmd (npm, agent). Los argumentos son siempre fijos.
const enShell = (cmd, args) => (process.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', [cmd, ...args].join(' ')]] : [cmd, args]);

function hay(cmd, args = ['--version']) {
  const r = spawnSync(...enShell(cmd, args), { encoding: 'utf8', timeout: 15_000, windowsHide: true });
  return r.status === 0 ? (r.stdout || r.stderr).trim().split('\n')[0] : null;
}

// Corre un comando con una ruedita mientras trabaja.
function conRuedita(texto, cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const cuadros = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    let i = 0;
    const timer = conColor ? setInterval(() => process.stdout.write(`\r  ${cian(cuadros[i++ % cuadros.length])} ${texto}`), 80) : null;
    const hijo = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let salida = '';
    hijo.stdout.on('data', (d) => (salida += d));
    hijo.stderr.on('data', (d) => (salida += d));
    hijo.on('close', (code) => {
      if (timer) {
        clearInterval(timer);
        process.stdout.write('\r\x1b[2K');
      }
      resolve({ code, salida });
    });
  });
}

// ---------- wizard ----------

async function main() {
  const { parseArgs } = await import('./lib/kit.mjs');
  const { encontrarClis } = await import('./despachar.mjs');
  const args = parseArgs(process.argv.slice(2));
  const si = Boolean(args.si) || !process.stdin.isTTY;
  const rl = si ? null : readline.createInterface({ input: process.stdin, output: process.stdout });
  const preguntar = async (texto, defecto = '') => {
    if (si) return defecto;
    const r = (await rl.question(`  ${texto}${defecto ? gris(` (${defecto})`) : ''} `)).trim();
    return r || defecto;
  };
  const confirmar = async (texto, defecto = true) => /^s/i.test(await preguntar(`${texto} [s/n]`, defecto ? 's' : 'n'));
  const TOTAL = 6;

  const arte = logo(conColor ? modoColor() : false), cartel = banner(conColor);
  const anchoLogo = Math.max(0, ...logo(false).split('\n').map((l) => l.length)), anchoCartel = banner(false).split('\n')[0].length;
  if (arte) console.log(`\n${correr(arte, anchoLogo, anchoCartel)}`);
  console.log(`\n${correr(cartel, anchoCartel, anchoLogo)}\n`);
  console.log(gris('  Este asistente deja el kit listo. No pide contraseñas ni claves, y no sube nada a ningún lado.'));

  // 1. Requisitos
  paso(1, TOTAL, 'Requisitos');
  const mayor = Number(process.versions.node.split('.')[0]);
  if (mayor < 20) {
    console.log(`  ✗ Node ${process.versions.node}: hace falta Node 20 o más nuevo (nodejs.org).`);
    process.exit(1);
  }
  ok(`Node ${process.versions.node}`);
  const git = hay('git');
  git ? ok(git) : falta('git no está instalado: lo necesita el despachador (git-scm.com)');

  // 2. Herramientas
  paso(2, TOTAL, 'Herramientas de IA');
  const clis = encontrarClis();
  const tiene = {
    'claude-code': clis['claude-code'] || hay('claude'),
    codex: clis.codex || hay('codex'),
    cursor: clis.cursor || hay('agent', ['--version']),
  };
  for (const h of HERRAMIENTAS) tiene[h.id] ? ok(h.nombre) : falta(`${h.nombre}: no la encontré (podés sumarla después)`);

  // 3. Planes
  paso(3, TOTAL, 'Tus planes');
  console.log(gris('  El kit reparte el trabajo según el plan de cada herramienta. Enter para saltear una que no usás.'));
  const presupuestoFile = path.join(ROOT, 'config', 'ai-budget.yaml');
  let presupuesto = fs.readFileSync(presupuestoFile, 'utf8');
  for (const h of HERRAMIENTAS) {
    const dado = args[`plan-${h.id}`];
    const plan = typeof dado === 'string' ? dado : await preguntar(`¿Qué plan tenés de ${h.nombre}? ${gris(`(${h.planes})`)}`);
    if (plan) {
      presupuesto = ponerPlan(presupuesto, h.id, plan);
      ok(`${h.nombre}: ${plan}`);
    }
  }
  fs.writeFileSync(presupuestoFile, presupuesto);
  console.log(gris('  Los límites y el consumo se corrigen con el panel de cada servicio: docs/presupuesto.md'));

  // 4. Datos personales
  paso(4, TOTAL, 'Datos personales');
  const datos = path.join(os.homedir(), '.orq', 'datos.yaml');
  if (args['sin-datos']) {
    falta('salteado');
  } else if (fs.existsSync(datos)) {
    ok(`ya tenés ${datos}`);
  } else if (await confirmar(`¿Creo ${datos} desde la plantilla, para que lo completes vos?`)) {
    fs.mkdirSync(path.dirname(datos), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'config', 'datos.plantilla.yaml'), datos);
    ok(`creado: completalo a mano. Las IAs nunca lo leen (docs/marcadores.md)`);
  }

  // 5. git y hook de privacidad
  paso(5, TOTAL, 'git y hook de privacidad');
  if (args['sin-git'] || !git) {
    falta('salteado');
  } else {
    if (!fs.existsSync(path.join(ROOT, '.git')) && (await confirmar('¿Inicio un repo git acá?'))) {
      spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: ROOT });
      ok('repo git creado');
    }
    if (fs.existsSync(path.join(ROOT, '.git'))) {
      spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'marcadores.mjs'), 'instalar-hook'], { cwd: ROOT, encoding: 'utf8' });
      ok('hook pre-commit: frena cualquier commit con un dato personal');
    }
  }
  if (args.npm || (!si && (await confirmar('¿Instalo las dependencias de npm? (solo hacen falta para npm run recorrer)', false)))) {
    const r = await conRuedita('npm install…', ...enShell('npm', ['install', '--no-audit', '--no-fund']), { cwd: ROOT });
    r.code === 0 ? ok('dependencias instaladas') : falta('npm install falló: probalo a mano');
  }

  // 6. Primer proyecto
  paso(6, TOTAL, 'Tu primer proyecto');
  let carpeta = typeof args.proyecto === 'string' ? args.proyecto : '';
  if (!carpeta && !si && (await confirmar('¿Creamos tu primer proyecto ahora?'))) carpeta = await preguntar('Carpeta del proyecto:', '../mi-proyecto');
  let proyecto = null;
  if (carpeta) {
    const nombre = typeof args.nombre === 'string' ? args.nombre : await preguntar('Nombre:', path.basename(carpeta));
    const destino = path.resolve(ROOT, carpeta);
    const r = await conRuedita(`creando ${nombre}…`, process.execPath, [path.join(ROOT, 'scripts', 'scaffold.mjs'), destino, '--nombre', nombre, ...(args['sin-git'] ? ['--sin-git'] : [])], { cwd: ROOT });
    if (r.code === 0) {
      ok(`${nombre} en ${destino}`);
      proyecto = destino;
    } else {
      console.log(`  ✗ no se pudo crear: ${r.salida.trim().split('\n').pop()}`);
    }
  } else {
    falta('después: node scripts/scaffold.mjs ../mi-proyecto --nombre "Mi proyecto"');
  }
  rl?.close();

  // Qué sigue
  const sigue = [
    `${negrita('npm run panel')}  → abre el panel en http://localhost:4173`,
    proyecto ? `Abrí ${negrita(path.relative(process.cwd(), proyecto) || proyecto)} en Claude Code y corré ${negrita('/new-project')}` : `En Claude Code, ${negrita('/new-project')} arma un proyecto con su spec y sus tareas`,
    `Leé ${negrita('AGENTS.md')} (las reglas de las IAs) y ${negrita('docs/index.md')}`,
  ];
  console.log(`\n${verde('Listo.')} Qué sigue:\n${sigue.map((s, i) => `  ${cian(String(i + 1))}. ${s}`).join('\n')}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  });
}
