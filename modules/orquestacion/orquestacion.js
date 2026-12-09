// Módulo "Orquestación": lee /api/estado (JSON global) o orchestration-state.json (un proyecto).

import {
  abreviarMiles,
  buildPanelHash,
  esEstadoGlobal,
  esEventoTeclado,
  estadoDesdeGlobal,
  keyframesOnda,
  ONDA_TEMA_CURVA,
  ONDA_TEMA_MS,
  radioOnda,
  siguienteTema,
  parsePanelHash,
  resolverGraphUrl,
} from './panel-utils.mjs';
//
//   <script type="module" src="orquestacion.js"></script>
//   <orquestacion-panel src="/orchestration-state.json" refresh="5"></orquestacion-panel>
//
// Atributos: src (URL del JSON), refresh (segundos entre lecturas, 0 = no recargar),
// demo-src (JSON de ejemplo si src falla), theme ("light" | "dark"; por defecto sigue al sistema).
// Sin dependencias ni build. Usa shadow DOM, así que se puede embeber en cualquier página.

const POS = {
  orquestadora: [50, 50],
  'claude-code': [17, 23],
  cursor: [83, 23],
  codex: [83, 77],
  humano: [17, 77],
};
const ACENTO = {
  orquestadora: 'var(--c-orq)',
  'claude-code': 'var(--c-claude)',
  cursor: 'var(--c-cursor)',
  codex: 'var(--c-codex)',
  humano: 'var(--c-humano)',
};
const NOMBRES = { orquestadora: 'Orquestadora', 'claude-code': 'Claude Code', cursor: 'Cursor', codex: 'Codex', humano: 'Humano' };
const ESTADO_NODO = {
  trabajando: 'Trabajando',
  libre: 'Libre',
  esperando: 'Esperando',
  bloqueada: 'Bloqueada',
  pausada: 'En pausa',
};
const TABS = [
  ['orquestacion', 'Orquestación'],
  ['consumo', 'Consumo'],
  ['codigo', 'Código'],
];
const ESTADO_TAREA = {
  pendiente: 'Pendiente',
  'en-curso': 'En curso',
  bloqueada: 'Bloqueada',
  'esperando-humano': 'Esperando al humano',
  hecha: 'Hecha',
  cancelada: 'Cancelada',
};

// Banner del instalador (scripts/instalar.mjs), en el encabezado con el gradiente del logo.
const BANNER = [
  '╔═╗╦═╗╔═╗╦ ╦╔═╗╔═╗╔╦╗╦═╗╔═╗╔╦╗╔═╗╦═╗  ╦╔═╦╔╦╗',
  '║ ║╠╦╝║  ╠═╣║╣ ╚═╗ ║ ╠╦╝╠═╣ ║ ║ ║╠╦╝  ╠╩╗║ ║ ',
  '╚═╝╩╚═╚═╝╩ ╩╚═╝╚═╝ ╩ ╩╚═╩ ╩ ╩ ╚═╝╩╚═  ╩ ╩╩ ╩ ',
].join('\n');

// El avatar del autor en ASCII a color: logo.json lo genera scripts/lib/logo.mjs (logoAscii, 46 columnas).
// Se lee una sola vez por página; si falta, el encabezado queda sin logo.
let logoDatos = null;
const cargarLogo = () =>
  (logoDatos ??= fetch(new URL('./logo.json', import.meta.url))
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null));

// Hash determinístico 0..1 (mismo glitch en cada carga, sin Math.random).
const hashF = (a, b = 0, c = 0) => {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const GLIFOS = '#%@&$8O0dbqpPYVL7JT/\\|()<>[]{}=+*^!~-_:;.';

// Dibuja el avatar en un canvas. dur > 0: entra con glitch (filas fuera de orden, glifos que se
// mezclan antes de asentarse, canales R y B corridos y franjas desplazadas); dur = 0: quieto.
function dibujarLogo(canvas, datos, dur = 0, claro = false) {
  const { filas, colores } = datos;
  const cols = Math.max(...filas.map((f) => f.length));
  const ctx = canvas.getContext('2d');
  const fs = 8;
  ctx.font = `600 ${fs}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
  const cw = Math.ceil(ctx.measureText('M').width * 10) / 10 || 4.4;
  const ch = cw * 2; // celdas de terminal: el doble de altas que anchas
  const W = Math.ceil(cols * cw), H = Math.ceil(filas.length * ch), dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
  const celdas = filas.map((f, y) => {
    let k = 0;
    return [...f].map((c, x) => {
      if (c === ' ') return null;
      const hex = colores[y].slice(k * 6, ++k * 6);
      // En el tema claro, los colores a la mitad para que el avatar no se lave sobre el fondo blanco.
      const col = claro ? '#' + [0, 2, 4].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.5).toString(16).padStart(2, '0')).join('') : `#${hex}`;
      return { c, x, y, col };
    });
  });
  const pintar = (t) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.font = `600 ${fs}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
    ctx.textBaseline = 'top';
    const p = dur ? Math.min(1, t / dur) : 1;
    const corr = (1 - p) ** 2 * 5; // separación de canales, en px
    const cuadro = Math.floor(t * 30);
    const franja = dur && [3, 9, 16].includes(cuadro) ? { y0: Math.floor(hashF(cuadro, 7) * filas.length), n: 3 + Math.floor(hashF(cuadro, 9) * 6), dx: (hashF(cuadro, 3) - 0.5) * 40 } : null;
    const capas = corr > 0.2 ? [['#ff3b6b', -corr], ['#00d7ff', corr], [null, 0]] : [[null, 0]];
    ctx.globalCompositeOperation = corr > 0.2 ? 'lighter' : 'source-over';
    for (const [tinte, dx] of capas) {
      for (const fila of celdas) for (const cel of fila) {
        if (!cel) continue;
        const entra = hashF(cel.y, 1) * 0.45 * dur, asienta = entra + (0.07 + hashF(cel.x, cel.y) * 0.28) * dur;
        if (t < entra) continue;
        let c = cel.c;
        if (t < asienta) c = GLIFOS[Math.floor(hashF(cel.x, cel.y, cuadro) * GLIFOS.length)];
        const desvio = franja && cel.y >= franja.y0 && cel.y < franja.y0 + franja.n ? franja.dx : 0;
        ctx.globalAlpha = tinte ? 0.55 * (1 - p) : 1;
        ctx.fillStyle = tinte ?? (t < asienta && hashF(cel.y, cuadro) > 0.6 ? '#af5fff' : cel.col);
        ctx.fillText(c, cel.x * cw + dx + desvio, cel.y * ch + (ch - fs) / 2);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };
  if (!dur) return pintar(0);
  let inicio = null;
  const paso = (ahora) => {
    inicio ??= ahora;
    const t = (ahora - inicio) / 1000;
    pintar(Math.min(t, dur));
    if (t < dur) canvas._raf = requestAnimationFrame(paso);
  };
  cancelAnimationFrame(canvas._raf);
  canvas._raf = requestAnimationFrame(paso);
}

// Tema elegido con el botón: se guarda en el navegador. La página que lo aloja puede pintar su fondo
// con html[data-orq-tema]. Los pseudo-elementos de View Transitions viven en el documento, no en el
// shadow DOM, así que su regla se agrega una vez al <head>.
const TEMA_CLAVE = 'orq-tema';
// Íconos Sun y Moon de Phosphor Icons (MIT, variante regular), copiados sin dependencia.
const phosphor = (d) => `<svg viewBox="0 0 256 256" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONO_SOL = phosphor('M120,40V16a8,8,0,0,1,16,0V40a8,8,0,0,1-16,0Zm72,88a64,64,0,1,1-64-64A64.07,64.07,0,0,1,192,128Zm-16,0a48,48,0,1,0-48,48A48.05,48.05,0,0,0,176,128ZM58.34,69.66A8,8,0,0,0,69.66,58.34l-16-16A8,8,0,0,0,42.34,53.66Zm0,116.68-16,16a8,8,0,0,0,11.32,11.32l16-16a8,8,0,0,0-11.32-11.32ZM192,72a8,8,0,0,0,5.66-2.34l16-16a8,8,0,0,0-11.32-11.32l-16,16A8,8,0,0,0,192,72Zm5.66,114.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32-11.32ZM48,128a8,8,0,0,0-8-8H16a8,8,0,0,0,0,16H40A8,8,0,0,0,48,128Zm80,80a8,8,0,0,0-8,8v24a8,8,0,0,0,16,0V216A8,8,0,0,0,128,208Zm112-88H216a8,8,0,0,0,0,16h24a8,8,0,0,0,0-16Z');
const ICONO_LUNA = phosphor('M233.54,142.23a8,8,0,0,0-8-2,88.08,88.08,0,0,1-109.8-109.8,8,8,0,0,0-10-10,104.84,104.84,0,0,0-52.91,37A104,104,0,0,0,136,224a103.09,103.09,0,0,0,62.52-20.88,104.84,104.84,0,0,0,37-52.91A8,8,0,0,0,233.54,142.23ZM188.9,190.34A88,88,0,0,1,65.66,67.11a89,89,0,0,1,31.4-26A106,106,0,0,0,96,56,104.11,104.11,0,0,0,200,160a106,106,0,0,0,14.92-1.06A89,89,0,0,1,188.9,190.34Z');
function estiloOnda() {
  if (document.getElementById('orq-onda-estilo')) return;
  const s = document.createElement('style');
  s.id = 'orq-onda-estilo';
  s.textContent = 'html.orq-onda::view-transition-old(root),html.orq-onda::view-transition-new(root){animation:none;mix-blend-mode:normal}';
  document.head.append(s);
}

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pct = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

function fechaCorta(s) {
  const m = String(s ?? '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return esc(s);
  return `${m[3]}/${m[2]}${m[4] ? ` ${m[4]}:${m[5]}` : ''}`;
}

function haceCuanto(iso) {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `hace ${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}

// Una ventana de consumo (5 h, semanal, pool mensual…).
function ventanaHtml(h, v) {
  const valor = v.sin_medir ? 'sin medir' : v.consumo_pct == null ? 'sin dato' : `${pct(v.consumo_pct)}% · ${esc(v.fuente)}`;
  // Con hora (AAAA-MM-DD HH:MM) se muestra hace cuánto se midió; si es solo el día, la fecha.
  const act = /\d{2}:\d{2}/.test(String(v.actualizado ?? ''))
    ? `act. ${haceCuanto(String(v.actualizado).replace(' ', 'T'))}`
    : v.actualizado
      ? `act. ${fechaCorta(v.actualizado)}`
      : '';
  const reinicio = v.sin_medir
    ? `reinició ${fechaCorta(v.proximo_reinicio)}`
    : v.proximo_reinicio
      ? `reinicia ${fechaCorta(v.proximo_reinicio)}`
      : esc(v.reinicio ?? '');
  return `
            <div class="win${v.sin_medir ? ' viejo' : ''}">
              <div class="lbl"><span>${esc(v.nombre)}</span><span>${valor}</span></div>
              <div class="bar ${esc(v.estado)}" role="progressbar" aria-label="${esc(h.nombre)} ${esc(v.nombre)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct(v.consumo_pct)}"><span style="width:${v.sin_medir ? 0 : pct(v.consumo_pct)}%"></span></div>
              <div class="lbl"><span>${reinicio}</span><span>${act}</span></div>
            </div>`;
}

const CSS = `
/* Tema por defecto: el del logo (negro azulado y el gradiente cian → azul → violeta del banner del instalador).
   theme="light" vuelve al claro. */
:host {
  --bg: #0b0b12; --surface: #12121c; --surface-2: #1a1a28; --text: #e9e9f2; --muted: #a3a3bc; --border: #262638;
  --c-orq: #b9b9cf; --c-claude: #ff9466; --c-cursor: #6b8fff; --c-codex: #3fd9a0; --c-humano: #ffc65a;
  --ok: #4fd18b; --aviso: #ffb347; --critico: #ff6b78; --info: #8fa2c7;
  --g1: #00d7ff; --g2: #5f87ff; --g3: #af5fff; --acento: #00d7ff;
  --grad: linear-gradient(90deg, var(--g1), var(--g2) 50%, var(--g3));
  --radius: 14px; --shadow: 0 1px 0 rgb(255 255 255 / .03) inset, 0 12px 32px -12px rgb(4 4 20 / .8);
  --mono: "JetBrains Mono", "Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, monospace;
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1); --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  overflow-x: clip;
  display: block; container-type: inline-size; color: var(--text); background: var(--bg);
  font: 14px/1.5 "Segoe UI Variable Text", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; border-radius: var(--radius);
  color-scheme: dark;
}
:host([theme="light"]) {
  --bg: #f6f5f2; --surface: #ffffff; --surface-2: #f0efeb; --text: #1c1b19; --muted: #625f58; --border: #e2e0da;
  --c-orq: #5c5a66; --c-claude: #c8643b; --c-cursor: #2d6fd6; --c-codex: #128a6a; --c-humano: #9a6a00;
  --ok: #2f8a4c; --aviso: #b97800; --critico: #c4372f; --info: #5b6b85;
  --g1: #0a9cc0; --g2: #3f63d6; --g3: #8a3fd6; --acento: #00789a;
  --shadow: 0 1px 2px rgb(0 0 0 / .06), 0 4px 14px rgb(0 0 0 / .05); color-scheme: light;
}
* { box-sizing: border-box; }
h1, h2, h3, p, ul { margin: 0; }
ul { padding: 0; list-style: none; }
button { font: inherit; color: inherit; }
.wrap { padding: 16px; display: grid; gap: 16px; }

.top { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; }
.top h1 { font-size: 18px; letter-spacing: -.01em; }
.top .proj { color: var(--muted); }
.top .proj a.repo { color: inherit; text-decoration: underline dotted; }
.top .global { flex: 1 1 220px; display: flex; align-items: center; gap: 10px; min-width: 200px; }
.top .meta { color: var(--muted); font-size: 12px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.proj-pick { flex: 1 1 200px; min-width: 0; max-width: 100%; }
.proj-pick select {
  width: 100%; max-width: 100%; min-height: 44px; padding: 8px 12px; border-radius: 8px;
  border: 1px solid var(--border); background: var(--surface); font: inherit; color: inherit;
}
.proj-pick select:focus-visible { outline: 2px solid var(--c-orq); outline-offset: 2px; }
.tokens-card { padding: 12px 14px; display: grid; gap: 10px; }
.tokens-card h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); font-weight: 600; margin: 0; }
.tokens-hero { display: flex; flex-wrap: wrap; gap: 10px; }
.tokens-ia { display: grid; gap: 6px; font-size: 12px; }
.tokens-ia li { display: flex; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--border); }
.tokens-ia li:last-child { border-bottom: 0; }
.tokens-ia .name { display: flex; align-items: center; gap: 6px; font-weight: 550; }
.btn { border: 1px solid var(--border); background: var(--surface); border-radius: 8px; padding: 4px 10px; cursor: pointer; font-size: 12px; }
.btn:hover { background: var(--surface-2); }
.btn:focus-visible { outline: 2px solid var(--c-orq); outline-offset: 2px; }

.bar { position: relative; flex: 1; height: 8px; border-radius: 99px; background: var(--surface-2); overflow: hidden; }
.bar > span { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: var(--fill, var(--c-orq)); transition: width .4s ease; }
.bar.ok { --fill: var(--ok); } .bar.aviso { --fill: var(--aviso); } .bar.critico { --fill: var(--critico); }
.num { font-variant-numeric: tabular-nums; font-size: 12px; color: var(--muted); min-width: 3.2em; text-align: right; }

.layout { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 16px; align-items: start; }
.panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow); }

.graph { position: relative; min-height: 500px; overflow: hidden; }
.graph > svg.edges { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.edge { fill: none; stroke-width: 1.5; opacity: .35; }
.edge.on { opacity: .9; stroke-dasharray: 6 6; animation: flow 1.2s linear infinite; }
.edge.handoff { stroke: var(--c-humano); stroke-width: 2; opacity: .9; stroke-dasharray: 2 6; stroke-linecap: round; }
@keyframes flow { to { stroke-dashoffset: -24; } }

.node {
  position: absolute; left: var(--x); top: var(--y); transform: translate(-50%, -50%);
  width: min(31%, 230px); background: var(--surface); border: 1px solid var(--border);
  border-top: 3px solid var(--accent); border-radius: var(--radius); padding: 10px 12px; box-shadow: var(--shadow);
  display: grid; gap: 8px;
}
.node header { display: flex; align-items: center; gap: 8px; }
.node h3 { font-size: 14px; flex: 1; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); flex: none; }
.chip { font-size: 11px; padding: 1px 8px; border-radius: 99px; background: var(--surface-2); color: var(--muted); white-space: nowrap; }
.chip.trabajando { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--text); }
.chip.esperando, .chip.aviso { background: color-mix(in srgb, var(--aviso) 18%, transparent); color: var(--text); }
.chip.bloqueada, .chip.pausada, .chip.critico { background: color-mix(in srgb, var(--critico) 18%, transparent); color: var(--text); }
.chip.ok { background: color-mix(in srgb, var(--ok) 16%, transparent); color: var(--text); }
.task { display: grid; gap: 4px; }
.task .id { font-size: 12px; color: var(--muted); display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.model { font-size: 11px; border: 1px solid var(--border); border-radius: 6px; padding: 0 6px; color: var(--text); }
.task .title { font-weight: 550; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.row { display: flex; align-items: center; gap: 8px; }
.node footer { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--muted); flex-wrap: wrap; }
.idle { color: var(--muted); font-size: 13px; }
.next { font-size: 12px; color: var(--muted); }
.next b { color: var(--text); font-weight: 550; }

.node.center { width: min(28%, 210px); text-align: center; justify-items: center; border-top-width: 1px; border-color: color-mix(in srgb, var(--c-orq) 50%, var(--border)); }
.ring { width: 92px; height: 92px; }
.ring circle { fill: none; stroke-width: 8; }
.ring .track { stroke: var(--surface-2); }
.ring .val { stroke: var(--c-orq); stroke-linecap: round; transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dasharray .4s ease; }
.ring text { fill: var(--text); font-size: 20px; font-weight: 650; text-anchor: middle; dominant-baseline: central; }
.center .stats { font-size: 12px; color: var(--muted); }

.approvals li { font-size: 12px; display: grid; gap: 1px; }
.approvals li + li { margin-top: 6px; }
.approvals .why { color: var(--muted); }

aside { display: grid; gap: 16px; }
aside section { padding: 12px 14px; display: grid; gap: 10px; }
aside h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); font-weight: 600; }
.tool { display: grid; gap: 6px; }
.tool + .tool { border-top: 1px solid var(--border); padding-top: 10px; }
.tool .head { display: flex; align-items: center; gap: 8px; }
.tool .head strong { flex: 1; }
.win { display: grid; gap: 2px; }
.win.viejo .bar { opacity: .35; }
.win.viejo .lbl span:last-child { font-style: italic; }
.win .lbl { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); gap: 8px; }
.pending { font-size: 12px; color: var(--muted); }

.alerts li { font-size: 12px; padding: 6px 8px; border-radius: 8px; border-left: 3px solid var(--info); background: var(--surface-2); }
.alerts li.aviso { border-left-color: var(--aviso); }
.alerts li.critico { border-left-color: var(--critico); }
.alerts li + li { margin-top: 6px; }
.alerts details summary { cursor: pointer; font-size: 12px; color: var(--muted); }
.alerts details ul { margin-top: 6px; }

.log { max-height: 360px; overflow: auto; }
.log li { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; font-size: 12px; padding: 6px 0; border-bottom: 1px solid var(--border); }
.log li:last-child { border-bottom: 0; }
.log time { color: var(--muted); font-variant-numeric: tabular-nums; }
.log .who { display: inline-flex; align-items: center; gap: 4px; font-weight: 550; }
.log .what { grid-column: 2; color: var(--muted); }

.errors { padding: 12px 14px; border-color: color-mix(in srgb, var(--critico) 40%, var(--border)); }
.errors li { font-size: 12px; font-family: ui-monospace, Consolas, monospace; }
.banner { padding: 12px 14px; display: grid; gap: 8px; }
.drop { border: 2px dashed var(--border); border-radius: var(--radius); padding: 24px; text-align: center; color: var(--muted); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }

.tabs { display: flex; gap: 4px; padding: 4px; background: var(--surface-2); border-radius: 10px; width: fit-content; max-width: 100%; overflow-x: auto; }
.tabs button { border: 0; background: transparent; padding: 6px 14px; border-radius: 7px; cursor: pointer; font-size: 13px; color: var(--muted); white-space: nowrap; }
.tabs button[aria-selected="true"] { background: var(--surface); color: var(--text); box-shadow: var(--shadow); font-weight: 600; }
.tabs button:focus-visible { outline: 2px solid var(--c-orq); outline-offset: 1px; }
[hidden] { display: none !important; }

.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; align-items: start; }
.card { padding: 14px; display: grid; gap: 12px; border-top: 3px solid var(--accent); }
.card header { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.card h3 { font-size: 15px; }
.card .sub { color: var(--muted); font-size: 12px; flex: 1; }
.card .how { font-size: 12px; color: var(--muted); }
.card .how b { color: var(--text); font-weight: 600; }
a.btn { text-decoration: none; display: inline-flex; align-items: center; gap: 4px; width: fit-content; }
.hist { display: grid; gap: 4px; font-size: 12px; }
.hist li { display: flex; justify-content: space-between; gap: 8px; color: var(--muted); border-bottom: 1px dashed var(--border); padding-bottom: 3px; }
.hist li span:first-child { color: var(--text); }
.note { font-size: 12px; color: var(--muted); }
code { font-family: ui-monospace, Consolas, monospace; font-size: 12px; background: var(--surface-2); padding: 1px 5px; border-radius: 5px; }

.stats { display: flex; flex-wrap: wrap; gap: 10px; }
.stat { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 8px 14px; min-width: 110px; }
.stat b { display: block; font-size: 20px; font-variant-numeric: tabular-nums; }
.stat span { font-size: 12px; color: var(--muted); }
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; align-items: start; }
.cols section { padding: 12px 14px; display: grid; gap: 8px; }
.cols h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); font-weight: 600; }
.rank li { display: grid; grid-template-columns: 1fr auto; gap: 0 8px; font-size: 13px; padding: 4px 0; border-bottom: 1px solid var(--border); }
.rank li:last-child { border-bottom: 0; }
.rank .file { grid-column: 1 / -1; font-size: 11px; color: var(--muted); font-family: ui-monospace, Consolas, monospace; overflow-wrap: anywhere; }
.frame { overflow: hidden; display: grid; }
.frame .bar-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.frame iframe { width: 100%; height: min(75vh, 760px); min-height: 420px; border: 0; background: #fff; }

.stick-top { display: grid; gap: 12px; }
.orq-mobile { display: none; }
.m-lines { display: grid; gap: 0; }
.m-lines li {
  display: grid; grid-template-columns: auto 1fr auto; gap: 6px 10px; align-items: center;
  font-size: 13px; padding: 10px 12px; border-bottom: 1px solid var(--border);
}
.m-lines li:last-child { border-bottom: 0; }
.m-lines .name { display: flex; align-items: center; gap: 6px; font-weight: 600; white-space: nowrap; }
.m-lines .task { grid-column: 2 / -1; color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.m-lines .pct { font-variant-numeric: tabular-nums; font-size: 12px; color: var(--muted); }
.aside-fold { border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); box-shadow: var(--shadow); }
.aside-fold > summary {
  list-style: none; cursor: pointer; padding: 10px 14px; font-size: 13px; text-transform: uppercase;
  letter-spacing: .06em; color: var(--muted); font-weight: 600; min-height: 44px; display: flex; align-items: center;
}
.aside-fold > summary::-webkit-details-marker { display: none; }
.aside-fold > summary::after { content: "▾"; margin-left: auto; font-size: 11px; opacity: .6; }
.aside-fold[open] > summary::after { transform: rotate(180deg); }
.aside-fold > .fold-body { padding: 0 14px 12px; display: grid; gap: 10px; }
.aside-fold > .fold-body > section.panel { border: 0; box-shadow: none; padding: 0; }
.consumo-fold > summary { font-size: 12px; text-transform: none; letter-spacing: 0; color: var(--text); font-weight: 550; min-height: 40px; padding: 8px 0; }
.codigo-fold > summary { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); font-weight: 600; min-height: 44px; padding: 10px 14px; }
.codigo-fold > section.panel { border: 0; box-shadow: none; border-radius: 0; }
.hist-mobile li { flex-direction: column; align-items: flex-start; gap: 2px; }
.hist-mobile li span:last-child { text-align: left; }
.open-wide { display: inline; }
.open-narrow { display: none; }
.meta-desktop-title { margin: 0; }

@container (max-width: 980px) { .layout { grid-template-columns: minmax(0, 1fr); } }
@container (min-width: 641px) {
  .aside-fold { border: 0; background: transparent; box-shadow: none; }
  .aside-fold > summary { display: none; }
  .aside-fold > .fold-body { padding: 0; }
  .aside-fold > .fold-body > section.panel { border: 1px solid var(--border); box-shadow: var(--shadow); padding: 12px 14px; }
  .consumo-meta-fold { border: 0; background: transparent; box-shadow: none; }
  .consumo-meta-fold > summary { display: none; }
  .codigo-fold { border: 0; background: transparent; box-shadow: none; }
  .codigo-fold > summary { display: none; }
}
@container (max-width: 640px) {
  .wrap { padding: 12px; gap: 12px; }
  .stick-top {
    position: sticky; top: 0; z-index: 8; background: var(--bg);
    margin: -12px -12px 0; padding: 12px 12px 8px; border-bottom: 1px solid var(--border);
  }
  .top h1 { font-size: 16px; }
  .top .global { flex: 1 1 140px; min-width: 0; }
  .btn-file { display: none !important; }
  .tabs { width: 100%; }
  .tabs button { flex: 1; min-height: 44px; padding: 10px 8px; }
  .graph { display: none !important; }
  .orq-mobile { display: block; }
  .layout { gap: 12px; }
  aside { gap: 12px; }
  .consumo-meta-fold { display: block; margin-top: 4px; }
  .hist.hist-mobile li { display: grid; gap: 2px; }
  .cols { grid-template-columns: 1fr; }
  .codigo-layout { display: flex; flex-direction: column; gap: 12px; }
  .codigo-graph.frame { order: -1; }
  .codigo-graph.frame iframe { height: 70vh; min-height: 280px; }
  .open-wide { display: none; }
  .open-narrow { display: inline; }
  .meta-desktop-title { display: none; }
  .codigo-fold section.panel h2 { display: none; }
}

/* ── Estética del logo (T-054) ─────────────────────────────────────────────── */
.panel { background: linear-gradient(180deg, rgb(255 255 255 / .018), transparent 40%), var(--surface); }
:host([theme="light"]) .panel { background: var(--surface); }
h2, aside h2, .cols h2, .tokens-card h2, .aside-fold > summary, .codigo-fold > summary {
  font-size: 14px; letter-spacing: -.005em; font-weight: 600; text-transform: none; color: var(--text);
}
.num, .stat b, .log time, .task .id, .model, .chip, .m-lines .pct { font-family: var(--mono); font-variant-numeric: tabular-nums; }
.chip { border-radius: 6px; font-size: 10.5px; letter-spacing: .02em; padding: 2px 7px; }
.model { border-radius: 4px; }

/* Encabezado: avatar en ASCII + banner */
.hero { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 24px; align-items: center; }
.logo { display: block; cursor: crosshair; }
.logo[hidden] { display: none; }
.hero-txt { display: grid; gap: 14px; min-width: 0; }
.banner-ascii {
  margin: 0; font: 600 14px/1 var(--mono); white-space: pre; letter-spacing: 0; overflow: hidden; width: fit-content; max-width: 100%;
  background: var(--grad); -webkit-background-clip: text; background-clip: text; color: transparent;
}
.top h1 { font-size: 13px; font-weight: 500; color: var(--muted); }
.top .proj { font-size: 15px; color: var(--text); font-weight: 550; text-wrap: balance; }
.bar { background: color-mix(in srgb, var(--text) 8%, transparent); height: 6px; }
.global .bar { height: 8px; }
.global .bar > span { background: var(--acento); }
.global .num { font-size: 13px; color: var(--text); }

/* Solapas con indicador que se desliza */
.tabs { position: relative; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; }
.tabs .ind {
  position: absolute; left: 0; top: 4px; bottom: 4px; width: var(--iw, 0); transform: translateX(var(--ix, 0));
  border-radius: 7px; background: var(--surface-2); box-shadow: inset 0 -2px 0 0 var(--acento);
  transition: transform 240ms var(--ease-out), width 240ms var(--ease-out); pointer-events: none;
}
.tabs.quieto .ind { transition: none; }
.tabs button { position: relative; z-index: 1; transition: color 160ms ease; }
.tabs button[aria-selected="true"] { background: transparent; box-shadow: none; }
@media (hover: hover) and (pointer: fine) { .tabs button:hover { color: var(--text); } }
.tabs button:active { transform: translateY(1px); }
[data-view].cambia { animation: vista 220ms var(--ease-out); }
@keyframes vista { from { opacity: 0; transform: translateY(4px); } }

/* Grafo: grilla de puntos tipo terminal y tarjetas con una luz que sigue al cursor */
.graph {
  min-height: 540px;
  background:
    radial-gradient(circle, color-mix(in srgb, var(--text) 9%, transparent) 1px, transparent 1.4px) 0 0 / 22px 22px,
    var(--surface);
}
.node {
  border: 1px solid var(--border); border-top: 2px solid var(--accent);
  background: color-mix(in srgb, var(--surface) 95%, var(--accent));
  box-shadow: var(--shadow);
  transition: border-color 200ms ease;
}
@media (hover: hover) and (pointer: fine) {
  .node:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); border-top-color: var(--accent); }
}
.node h3 { font-size: 14.5px; letter-spacing: -.005em; }
.node.center { border: 1px solid var(--border); }

.ring { width: 104px; height: 104px; }
.ring .val { stroke: var(--acento); }
.ring text { font-family: var(--mono); font-size: 19px; }
.dot { position: relative; }
.node:has(.chip.trabajando) .dot::after {
  content: ""; position: absolute; inset: 0; border-radius: 50%; background: var(--accent);
  animation: latido 1.8s var(--ease-out) infinite;
}
@keyframes latido { from { transform: scale(1); opacity: .7; } 70%, to { transform: scale(3.2); opacity: 0; } }
.edge { stroke-width: 1.5; opacity: .28; }
.edge.on { opacity: 1; stroke-width: 2; stroke-dasharray: 3 9; stroke-linecap: round; animation: flow 1s linear infinite; }
@keyframes flow { to { stroke-dashoffset: -24; } }

/* Primera carga: entrada escalonada, anillo y barras que se llenan (una sola vez, no en cada refresco) */
.primera .entra { animation: entra 420ms var(--ease-out) both; animation-delay: calc(var(--i, 0) * 55ms); }
@keyframes entra { from { opacity: 0; transform: translateY(10px) scale(.985); } }
.primera .node.entra { animation-name: entra-nodo; }
@keyframes entra-nodo { from { opacity: 0; transform: translate(-50%, calc(-50% + 12px)) scale(.97); } to { transform: translate(-50%, -50%); } }
.primera .bar > span { animation: llena 900ms var(--ease-out) both; animation-delay: 240ms; transform-origin: left; }
@keyframes llena { from { transform: scaleX(0); } }
[data-view].cambia .bar > span { animation: llena 700ms var(--ease-out) both; animation-delay: 80ms; transform-origin: left; }
.primera .ring .val { animation: anillo 1100ms var(--ease-out) both; animation-delay: 260ms; }
@keyframes anillo { from { stroke-dasharray: 0 999; } }
.primera .edge { animation: traza 600ms var(--ease-out) 320ms both; }
.primera .edge.on { animation: traza 600ms var(--ease-out) 320ms both, flow 1s linear 920ms infinite; }
@keyframes traza { from { opacity: 0; } }

.alerts li { background: color-mix(in srgb, var(--info) 8%, var(--surface-2)); }
.alerts li.aviso { background: color-mix(in srgb, var(--aviso) 9%, var(--surface-2)); }
.alerts li.critico { background: color-mix(in srgb, var(--critico) 10%, var(--surface-2)); }
.btn { background: var(--surface-2); transition: border-color 160ms ease, transform 120ms ease; }
@media (hover: hover) and (pointer: fine) { .btn:hover { border-color: color-mix(in srgb, var(--acento) 55%, var(--border)); background: var(--surface-2); } }
.btn:active { transform: scale(.97); }
.btn:focus-visible, .tabs button:focus-visible, .proj-pick select:focus-visible { outline: 2px solid var(--acento); outline-offset: 2px; }
.stat { background: var(--surface-2); }
.card { border-top-width: 2px; }
code { background: var(--surface-2); font-family: var(--mono); }
@media (hover: hover) and (pointer: fine) { .log li:hover { background: color-mix(in srgb, var(--text) 3%, transparent); } }

.btn-tema { display: inline-grid; place-items: center; min-width: 32px; min-height: 28px; padding: 4px 8px; color: var(--acento); }

/* T-057: auditoría aplicada. Radios: 14 px contenedores, 8 px controles, 4 px etiquetas (barras en píldora). */
.sep { display: inline; }
.sep > * + *::before { content: ""; display: inline-block; width: 1px; height: .85em; margin: 0 8px; background: var(--border); vertical-align: -1px; }
.stats.sep { display: block; }
.log .who b, .tokens-ia .name, .tool .head strong { color: color-mix(in srgb, var(--accent) 75%, var(--text)); }
.log .who { font-weight: 400; }
.cards { grid-template-columns: minmax(0, 1fr); gap: 12px; }
.card { grid-template-columns: minmax(200px, 260px) minmax(0, 1fr); align-items: start; gap: 12px 28px; border-top: 1px solid var(--border); border-left: 3px solid var(--accent); }
.card .id-col { display: grid; gap: 10px; align-content: start; }
.card .wins { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 24px; }
.card .consumo-meta-fold { grid-column: 1 / -1; }
.tabs, .btn, .proj-pick select, .alerts li, .stat { border-radius: 8px; }
.tabs .ind, .chip, .model, code { border-radius: 4px; }
@container (max-width: 760px) { .card { grid-template-columns: minmax(0, 1fr); } }

@container (max-width: 640px) {
  .hero { grid-template-columns: 1fr; }
  .btn-tema { min-width: 44px; min-height: 44px; }
  .m-lines .chip { justify-self: start; }
  .logo, .banner-ascii { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .primera .entra, .primera .node.entra, .primera .bar > span, .primera .ring .val { animation: entra-suave 200ms ease both; }
  @keyframes entra-suave { from { opacity: 0; } }
  .primera .edge, .primera .edge.on, .edge.on { animation: none; }
  .node:has(.chip.trabajando) .dot::after { animation: none; display: none; }
  .tabs .ind { transition: none; }
  [data-view].cambia, [data-view].cambia .bar > span { animation: none; }
}
`;

class OrquestacionPanel extends HTMLElement {
  static observedAttributes = ['src', 'refresh'];

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    this.state = null;
    this.globalRaw = null;
    this.proyectoId = null;
    this.error = null;
    this.apiFallback = null;
    this.origen = 'src';
    this.timer = null;
    this.tick = null;
  }

  connectedCallback() {
    const fromHash = parsePanelHash(location.hash);
    if (fromHash.tab && TABS.some(([t]) => t === fromHash.tab)) this.tab = fromHash.tab;
    else if (this.hasAttribute('sync-hash') && (location.hash === '#consumo' || location.hash === '#codigo')) {
      this.tab = location.hash.slice(1);
    } else this.tab = this.getAttribute('tab') || 'orquestacion';
    this.pendingProyectoId = fromHash.p;
    if (!this.hasAttribute('theme')) {
      let guardado = null;
      try {
        guardado = localStorage.getItem(TEMA_CLAVE);
      } catch {
        /* sin almacenamiento: queda el oscuro */
      }
      if (guardado === 'light' || guardado === 'dark') this.setAttribute('theme', guardado);
    }
    document.documentElement.dataset.orqTema = this.getAttribute('theme') === 'light' ? 'light' : 'dark';
    this.root.innerHTML = `<style>${CSS}</style><div class="wrap"></div>`;
    this.wrap = this.root.querySelector('.wrap');
    this.ro = null;
    this.roHost = null;
    this.addEventListener('dragover', (e) => e.preventDefault());
    this.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) this.loadFile(file);
    });
    this.ro = new ResizeObserver(() => {
      this.drawEdges();
      this.syncFolds();
    });
    this.roHost = new ResizeObserver(() => {
      this.syncFolds();
      this.moverIndicador();
    });
    this.root.addEventListener('click', (e) => this.recordarFold(e));
    this.start();
    this.tick = setInterval(() => this.updateAge(), 1000);
    // Cambiar #p=… sin recargar (atrás/adelante, un link) también cambia de proyecto.
    this.onHash = () => {
      const { p } = parsePanelHash(location.hash);
      if (p) this.selectProyecto(p);
    };
    window.addEventListener('hashchange', this.onHash);
  }

  disconnectedCallback() {
    window.removeEventListener('hashchange', this.onHash);
    clearInterval(this.timer);
    clearInterval(this.tick);
    this.ro?.disconnect();
    this.roHost?.disconnect();
  }

  // Desplegables: abiertos en escritorio y cerrados en celular, pero solo se reaplica cuando cambia
  // el modo (rotar, achicar la ventana). Lo que el humano abre o cierra a mano se respeta aunque el
  // panel se actualice o cambie el alto de la página (antes cada ResizeObserver los volvía a cerrar).
  // medir = false (al redibujar): usa el modo ya conocido sin leer el ancho. Leerlo ahí fuerza un
  // cálculo de la página con los desplegables recién creados y todavía cerrados; la página queda
  // más corta que la pantalla y el navegador manda el scroll arriba en cada refresco (T-058).
  // Los cambios de ancho los atiende el ResizeObserver, que llama con medir = true.
  syncFolds(medir = true) {
    if (!this.root) return;
    let modo = this.foldModo;
    if (medir || !modo) {
      const w = this.clientWidth || 0;
      if (!w) return; // oculto: no decidir con ancho 0
      modo = w >= 641 ? 'ancho' : 'angosto';
    }
    this.foldUsuario ??= new Map();
    if (modo !== this.foldModo) {
      this.foldModo = modo;
      this.foldUsuario.clear();
    }
    const vistos = new Map();
    for (const d of this.root.querySelectorAll('details.fold-sync')) {
      const base = d.querySelector(':scope > summary')?.textContent.trim() ?? '';
      const n = (vistos.get(base) ?? 0) + 1;
      vistos.set(base, n);
      const clave = `${base}#${n}`;
      d.dataset.foldKey = clave;
      const deseado = this.foldUsuario.has(clave) ? this.foldUsuario.get(clave) : modo === 'ancho';
      if (d.open !== deseado) d.open = deseado;
    }
  }

  // El clic en un <summary> ocurre antes de que el navegador abra o cierre: el nuevo estado es !open.
  recordarFold(e) {
    const s = e.target?.closest?.('summary');
    const d = s?.parentElement;
    if (!d || !d.classList.contains('fold-sync') || d.querySelector(':scope > summary') !== s) return;
    if (!d.dataset.foldKey) this.syncFolds();
    this.foldUsuario ??= new Map();
    this.foldUsuario.set(d.dataset.foldKey, !d.open);
  }

  attributeChangedCallback() {
    if (this.wrap) this.start();
  }

  start() {
    clearInterval(this.timer);
    if (this.origen !== 'archivo' && this.origen !== 'demo') this.origen = 'src';
    this.loadLive();
    const every = Number(this.getAttribute('refresh') ?? 5);
    if (every > 0) {
      this.timer = setInterval(() => {
        if (this.origen === 'archivo' || this.origen === 'demo') return;
        this.loadLive();
      }, every * 1000);
    }
  }

  apiEstadoUrl() {
    return new URL('/api/estado', document.baseURI).href;
  }

  elegirProyectoId(global) {
    const list = global.proyectos ?? [];
    const ids = new Set(list.map((p) => p.id));
    if (this.pendingProyectoId && ids.has(this.pendingProyectoId)) return this.pendingProyectoId;
    if (this.proyectoId && ids.has(this.proyectoId)) return this.proyectoId;
    return list[0]?.id ?? null;
  }

  applyPayload(data, { viaApi = false, fallbackNote = null } = {}) {
    this.apiFallback = viaApi ? null : fallbackNote;
    if (esEstadoGlobal(data)) {
      this.globalRaw = data;
      this.proyectoId = this.elegirProyectoId(data);
      this.pendingProyectoId = null;
      this.state = estadoDesdeGlobal(data, this.proyectoId);
      this.origen = viaApi ? 'api' : this.origen === 'demo' ? 'demo' : 'src';
    } else {
      this.globalRaw = null;
      this.proyectoId = null;
      this.pendingProyectoId = null;
      this.state = data;
      if (this.origen !== 'demo' && this.origen !== 'archivo') this.origen = viaApi ? 'api' : 'src';
    }
    this.forced = false;
    this.render();
  }

  async loadLive() {
    const fallback = this.getAttribute('src');
    if (!fallback) {
      this.error = 'Falta el atributo src.';
      return this.render();
    }
    const pedido = (this.pedido = (this.pedido ?? 0) + 1);
    const apiUrl = this.apiEstadoUrl();
    let data = null;
    let viaApi = false;
    let apiErr = null;
    try {
      const res = await fetch(apiUrl, { cache: 'no-store' });
      if (res.ok) {
        data = await res.json();
        viaApi = true;
      } else apiErr = `HTTP ${res.status}`;
    } catch (e) {
      apiErr = e.message;
    }
    if (!data) {
      try {
        const res = await fetch(fallback, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
      } catch (e) {
        if (pedido !== this.pedido) return;
        const detalle = apiErr ? `/api/estado (${apiErr}) y ${fallback} (${e.message})` : `${fallback} (${e.message})`;
        const nuevo = `No pude leer ${detalle}.`;
        if (nuevo !== this.error) {
          this.error = nuevo;
          this.render();
        }
        return;
      }
    }
    if (pedido !== this.pedido) return;
    this.error = null;
    const generado = data.generado;
    if (this.state && generado === this.state.generado && !this.forced && viaApi === (this.origen === 'api')) return;
    const fallbackNote = !viaApi && apiErr ? `No pude leer /api/estado (${apiErr}); uso el JSON local.` : null;
    this.applyPayload(data, { viaApi, fallbackNote });
  }

  async load(url = this.getAttribute('src')) {
    if (!url) {
      this.error = 'Falta el atributo src.';
      return this.render();
    }
    const pedido = (this.pedido = (this.pedido ?? 0) + 1);
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (pedido !== this.pedido) return;
      this.error = null;
      if (this.state && data.generado === this.state.generado && !this.forced) return;
      this.applyPayload(data, { viaApi: false });
    } catch (e) {
      if (pedido !== this.pedido) return;
      const nuevo = `No pude leer ${url} (${e.message}).`;
      if (nuevo !== this.error) {
        this.error = nuevo;
        this.render();
      }
    }
  }

  async loadFile(file) {
    this.pedido = (this.pedido ?? 0) + 1;
    clearInterval(this.timer);
    try {
      const data = JSON.parse(await file.text());
      this.origen = 'archivo';
      this.error = null;
      this.apiFallback = null;
      this.applyPayload(data);
    } catch (e) {
      this.error = `El archivo no es un JSON válido (${e.message}).`;
      this.render();
    }
  }

  loadDemo() {
    clearInterval(this.timer);
    this.origen = 'demo';
    this.forced = true;
    this.load(this.getAttribute('demo-src'));
  }

  updateAge() {
    const el = this.root.querySelector('[data-age]');
    if (el && this.state?.generado) el.textContent = haceCuanto(this.state.generado);
  }

  // Esqueleto fijo con solapas. Se arma una sola vez: así el iframe del grafo de código
  // no se recarga cada vez que llega un estado nuevo (cada pocos segundos).
  ensureSkeleton() {
    if (this.wrap.querySelector('[data-view]')) return;
    this.wrap.innerHTML = `
      <div class="stick-top">
        <div class="hero">
          <canvas class="logo" data-logo hidden role="img" aria-label="Avatar del autor del kit en arte ASCII"></canvas>
          <div class="hero-txt">
            <pre class="banner-ascii" aria-hidden="true">${BANNER}</pre>
            <div data-top></div>
          </div>
        </div>
        <div data-tokens></div>
        <nav class="tabs quieto" role="tablist" aria-label="Vistas">
          <span class="ind" aria-hidden="true"></span>
          ${TABS.map(([id, label]) => `<button role="tab" id="tab-${id}" data-tab="${id}" aria-controls="view-${id}">${label}</button>`).join('')}
        </nav>
      </div>
      <div data-banner></div>
      ${TABS.map(([id]) => `<div role="tabpanel" id="view-${id}" data-view="${id}" aria-labelledby="tab-${id}" hidden></div>`).join('')}
      <div data-errors></div>`;
    const codigo = this.wrap.querySelector('[data-view="codigo"]');
    codigo.innerHTML = `
      <div class="codigo-layout">
        <div data-codigo style="display:grid;gap:16px"></div>
        <section class="panel frame codigo-graph" data-frame hidden>
          <div class="bar-top"><strong>Grafo interactivo</strong><a class="btn" data-open target="_blank" rel="noopener noreferrer"><span class="open-wide">Abrir en pestaña nueva ↗</span><span class="open-narrow">Pantalla completa ↗</span></a></div>
          <iframe title="Grafo de código generado por Graphify"></iframe>
        </section>
      </div>`;
    const tabs = [...this.wrap.querySelectorAll('[role="tab"]')];
    tabs.forEach((b, i) => {
      b.addEventListener('click', () => this.selectTab(b.dataset.tab));
      b.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        const next = tabs[(i + d + tabs.length) % tabs.length];
        next.focus();
        this.selectTab(next.dataset.tab);
      });
    });
    this.wrap.querySelector('[data-view="orquestacion"]').innerHTML = `
      <div class="layout">
        <section class="panel orq-mobile" data-orq-mobile aria-label="Resumen de herramientas"></section>
        <section class="panel graph" aria-label="Grafo de orquestación"><svg class="edges" aria-hidden="true"></svg><div data-nodes></div></section>
        <aside data-aside></aside>
      </div>`;
    this.ro.disconnect();
    this.ro.observe(this.wrap.querySelector('.graph'));
    this.roHost.disconnect();
    this.roHost.observe(this);
    this.selectTab(this.tab);
    // Primera carga: entrada escalonada (se saca la clase después, así los refrescos no la repiten).
    this.wrap.classList.add('primera');
    this.primeraHasta = performance.now() + 1800;
    setTimeout(() => this.wrap.classList.remove('primera'), 1800);
    requestAnimationFrame(() => {
      this.moverIndicador();
      this.wrap.querySelector('.tabs')?.classList.remove('quieto');
    });
    const canvas = this.wrap.querySelector('[data-logo]');
    cargarLogo().then((datos) => {
      if (!datos?.filas?.length || !canvas.isConnected) return;
      canvas.hidden = false;
      const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.logo = { canvas, datos };
      dibujarLogo(canvas, datos, quieto ? 0 : 1.2, !this.oscuro());
      if (!quieto) canvas.addEventListener('pointerenter', () => dibujarLogo(canvas, datos, 0.5, !this.oscuro()));
    });
  }

  // El indicador de la solapa activa se desliza hasta ella.
  moverIndicador() {
    const tabs = this.wrap.querySelector('.tabs');
    const b = tabs?.querySelector('[aria-selected="true"]');
    if (!b || !b.offsetWidth) return;
    tabs.style.setProperty('--ix', `${b.offsetLeft}px`);
    tabs.style.setProperty('--iw', `${b.offsetWidth}px`);
  }

  // Marca lo que entra escalonado en la primera carga.
  marcarEntrada() {
    if (!this.wrap.classList.contains('primera') || performance.now() > this.primeraHasta) return;
    const orden = ['.hero', '[data-tokens] > *', '.tabs', '.node.center', '.node[data-node="claude-code"]', '.node[data-node="cursor"]', '.node[data-node="codex"]', '.node[data-node="humano"]', 'aside > *', '.orq-mobile'];
    let i = 0;
    for (const sel of orden) for (const el of this.wrap.querySelectorAll(sel)) {
      el.classList.add('entra');
      el.style.setProperty('--i', String(i++));
    }
  }

  selectTab(id) {
    if (!TABS.some(([t]) => t === id)) id = 'orquestacion';
    this.tab = id;
    for (const b of this.wrap.querySelectorAll('[role="tab"]')) {
      const on = b.dataset.tab === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    for (const v of this.wrap.querySelectorAll('[data-view]')) {
      const antes = v.hidden;
      v.hidden = v.dataset.view !== id;
      if (antes && !v.hidden) {
        v.classList.remove('cambia');
        void v.offsetWidth;
        v.classList.add('cambia');
      }
    }
    this.moverIndicador();
    if (this.hasAttribute('sync-hash')) {
      const h = buildPanelHash({ p: this.proyectoId, tab: id });
      history.replaceState(null, '', h || location.pathname + location.search);
    }
    if (id === 'orquestacion') this.drawEdges();
    if (id === 'codigo') this.updateFrame();
  }

  render() {
    const s = this.state;
    if (!s) {
      this.wrap.innerHTML = this.renderEmpty();
      this.bindControls();
      return;
    }
    this.ensureSkeleton();
    const nodos = Object.fromEntries((s.nodos ?? []).map((n) => [n.id, n]));
    const $ = (sel) => this.wrap.querySelector(sel);
    $('[data-top]').innerHTML = this.renderTop(s);
    $('[data-tokens]').innerHTML = s.tokens ? this.renderTokensCard(s.tokens) : '';
    $('[data-banner]').innerHTML = `
      ${this.apiFallback && (this.origen === 'src' || this.origen === 'api') ? `<div class="panel banner" role="status">${esc(this.apiFallback)}</div>` : ''}
      ${this.error && (this.origen === 'src' || this.origen === 'api') ? `<div class="panel banner" role="status">${esc(this.error)} Muestro el último estado leído.</div>` : ''}
      ${this.origen === 'demo' ? '<div class="panel banner" role="status">Estás viendo datos de demostración.</div>' : ''}`;
    $('[data-nodes]').innerHTML = `
      ${this.renderCenter(nodos.orquestadora)}
      ${['claude-code', 'cursor', 'codex'].map((id) => this.renderTool(nodos[id] ?? { id, nombre: NOMBRES[id], estado: 'libre' })).join('')}
      ${this.renderHuman(nodos.humano)}`;
    $('[data-orq-mobile]').innerHTML = this.renderOrqMobile(nodos);
    $('[data-aside]').innerHTML = `
      ${this.renderAlerts(s.alertas ?? [])}
      <details class="aside-fold fold-sync">
        <summary>Consumo</summary>
        <div class="fold-body">${this.renderBudget(s.presupuesto)}</div>
      </details>
      <details class="aside-fold fold-sync">
        <summary>Eventos</summary>
        <div class="fold-body">${this.renderLog(s.eventos ?? [])}</div>
      </details>`;
    $('[data-view="consumo"]').innerHTML = this.renderConsumo(s.presupuesto);
    $('[data-codigo]').innerHTML = this.renderCodigo(s.codigo);
    $('[data-errors]').innerHTML = this.renderErrors(s.errores ?? []);
    this.bindControls();
    this.syncFolds(false);
    this.drawEdges();
    this.marcarEntrada();
    if (this.tab === 'codigo') this.updateFrame();
  }

  // URL del grafo HTML: el atributo graph-src manda; si no, la ruta del estado relativa al JSON leído.
  graphUrl() {
    const c = this.state?.codigo;
    if (this.getAttribute('graph-src')) return new URL(this.getAttribute('graph-src'), document.baseURI).href;
    if (!c?.html || this.origen === 'archivo') return null;
    const base = this.origen === 'demo' ? this.getAttribute('demo-src') : this.getAttribute('src');
    return resolverGraphUrl(c.html, base, document.baseURI, c.generado);
  }

  updateFrame() {
    const frame = this.wrap.querySelector('[data-frame]');
    if (!frame) return;
    const url = this.graphUrl();
    frame.hidden = !url;
    if (!url) return;
    const iframe = frame.querySelector('iframe');
    if (iframe.dataset.url !== url) {
      iframe.dataset.url = url; // solo se recarga cuando Graphify regeneró el grafo
      iframe.src = url;
    }
    frame.querySelector('[data-open]').href = url;
  }

  renderConsumo(p) {
    const tools = Object.entries(p?.herramientas ?? {});
    if (!tools.length) return '<div class="panel banner">Sin config/ai-budget.yaml.</div>';
    const cards = tools
      .map(([id, h]) => {
        const chip =
          h.estado === 'sin-datos'
            ? '<span class="chip">Sin dato</span>'
            : `<span class="chip ${esc(h.estado)}">${esc({ ok: 'OK', aviso: 'Cerca del límite', critico: 'Crítico' }[h.estado] ?? h.estado)}</span>`;
        const ventanas = (h.ventanas ?? [])
          .map(
            (v) => ventanaHtml(h, v),
          )
          .join('');
        const historial = (h.ventanas ?? [])
          .flatMap((v) => (v.historial ?? []).map((r) => ({ ...r, ventana: v.nombre })))
          .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))
          .slice(0, 6);
        const histRows = historial.length
          ? `<ul class="hist hist-mobile">${historial
              .map(
                (r) =>
                  `<li><span class="sep"><span>${fechaCorta(r.fecha)}</span><span>${esc(r.ventana)}</span></span><span class="sep"><span>${r.de == null ? '' : `${r.de}% → `}${pct(r.a)}%</span><span>${esc(r.fuente)}</span>${r.actor ? `<span>${esc(NOMBRES[r.actor] ?? r.actor)}</span>` : ''}</span></li>`,
              )
              .join('')}</ul>`
          : '<p class="note">Todavía no hay registros.</p>';
        const metaExtra = [
          h.restablecimientos_gratis ? `<p class="note"><b>Restablecimientos:</b> ${esc(h.restablecimientos_gratis)}</p>` : '',
          h.notas ? `<p class="note">${esc(h.notas)}</p>` : '',
        ]
          .filter(Boolean)
          .join('');
        const metaBlock =
          historial.length || metaExtra
            ? `<details class="consumo-meta-fold fold-sync panel" style="padding:12px 14px;display:grid;gap:8px">
                 <summary>Historial y notas</summary>
                 <p class="how meta-desktop-title"><b>Últimas actualizaciones</b></p>
                 ${histRows}
                 ${metaExtra}
               </details>`
            : '';
        return `
          <article class="panel card" style="--accent:${ACENTO[id] ?? 'var(--info)'}">
            <div class="id-col"><header><h3>${esc(h.nombre)}</h3><span class="sub">${esc(h.servicio ?? '')} ${esc(h.plan ?? '')}${h.precio_mes ? ` · USD ${esc(h.precio_mes)}/mes` : ''}</span>${chip}</header>
            ${h.panel_url ? `<a class="btn" href="${esc(h.panel_url)}" target="_blank" rel="noopener noreferrer">Abrir panel oficial de uso ↗</a>` : ''}
            ${h.panel ? `<p class="how"><b>Dónde se mira:</b> ${esc(h.panel)}</p>` : ''}</div>
            <div class="wins">${h.limites_confirmados ? ventanas : '<p class="pending">Límites sin confirmar.</p>'}</div>
            ${metaBlock}
          </article>`;
      })
      .join('');
    return `
      <div style="display:grid;gap:12px">
        <div class="cards">${cards}</div>
        <p class="note">Para actualizar: <code>node scripts/consumo.mjs &lt;herramienta&gt; &lt;ventana&gt; &lt;N&gt; --fuente panel</code> con el valor del panel oficial, o <code>+N</code> como estimación al cerrar una tarea.</p>
      </div>`;
  }

  renderCodigo(c) {
    if (!c) {
      return `
        <div class="panel banner">
          <strong>Todavía no hay grafo de código.</strong>
          <span>Generalo con <code>npm run graph:setup</code>: Graphify en modo solo código, local y sin gastar tokens.</span>
        </div>`;
    }
    const stat = (n, label) => `<div class="stat"><b>${esc(n)}</b><span>${label}</span></div>`;
    const ubic = (x) => (x.archivo ? `<span class="file">${esc(x.archivo)}${x.linea ? `:${esc(String(x.linea).replace(/^L/, ''))}` : ''}</span>` : '');
    const fold = (title, body) =>
      `<details class="codigo-fold fold-sync panel"><summary>${title}</summary>${body}</details>`;
    const gods = fold(
      'Más conectados',
      `<section class="panel"><h2>Más conectados</h2><ul class="rank">${(c.gods ?? []).map((g) => `<li><span>${esc(g.nombre)}</span><span class="num">${esc(g.conexiones)}</span>${ubic(g)}</li>`).join('')}</ul></section>`,
    );
    const comunidades = fold(
      'Comunidades',
      `<section class="panel"><h2>Comunidades</h2><ul class="rank">${(c.comunidades ?? []).map((m) => `<li><span>${esc(m.nombre)}</span><span class="num">${esc(m.nodos)}</span><span class="file">${(m.archivos ?? []).map(esc).join(' · ')}</span></li>`).join('')}</ul></section>`,
    );
    const sorpresas = c.sorpresas?.length
      ? fold(
          'Conexiones sorprendentes',
          `<section class="panel"><h2>Conexiones sorprendentes</h2><ul class="rank">${c.sorpresas.map((x) => `<li><span>${esc(x.de)} → ${esc(x.a)}</span><span class="num">${esc(x.relacion ?? '')}</span><span class="file">${(x.archivos ?? []).map(esc).join(' · ')}</span></li>`).join('')}</ul></section>`,
        )
      : '';
    return `
      <div class="stats">
        ${stat(c.nodos, 'nodos')}${stat(c.aristas, 'conexiones')}${stat(c.total_comunidades ?? c.comunidades?.length ?? 0, 'comunidades')}
        <div class="stat"><b>${esc(haceCuanto(c.generado))}</b><span>generado${c.commit ? ` · commit ${esc(String(c.commit).slice(0, 7))}` : ''}</span></div>
      </div>
      <div class="cols">${gods}${comunidades}${sorpresas}</div>
      <p class="note">${c.html ? 'El grafo interactivo es el de Graphify (carga vis-network desde unpkg).' : 'Falta graphify-out/graph.html: corré <code>graphify cluster-only .</code>.'} Se actualiza solo en cada commit, o a mano con <code>npm run graph</code>.</p>`;
  }

  renderEmpty() {
    const demo = this.getAttribute('demo-src');
    return `
      <div class="panel banner" role="status">
        <strong>Todavía no hay estado para mostrar.</strong>
        <span>${esc(this.error ?? 'Cargando…')}</span>
        <span>Generalo con <code>node scripts/build-state.mjs</code> y abrí este módulo con <code>node scripts/serve.mjs</code>, o cargá el JSON a mano.</span>
        <div class="row">
          ${this.fileButton()}
          ${demo ? '<button class="btn" data-demo>Ver demo</button>' : ''}
        </div>
      </div>
      <div class="drop">Soltá acá un orchestration-state.json</div>`;
  }

  fileButton() {
    return `<label class="btn btn-file">Cargar JSON<input type="file" accept=".json,application/json" class="sr" data-file></label>`;
  }

  renderOrqMobile(nodos) {
    const linea = (id, n) => {
      const accent = ACENTO[id] ?? 'var(--info)';
      const nombre = esc(n?.nombre ?? NOMBRES[id] ?? id);
      let estado = esc(ESTADO_NODO[n?.estado] ?? n?.estado ?? 'libre');
      let tarea = 'libre';
      if (id === 'humano') {
        const nApr = n?.aprobaciones?.length ?? 0;
        estado = nApr ? `${nApr} pendiente${nApr === 1 ? '' : 's'}` : 'Libre';
        tarea = nApr ? esc(n.aprobaciones[0]?.id ?? '') : 'libre';
      } else if (n?.tarea_actual) {
        tarea = `${esc(n.tarea_actual.id)} · ${esc(n.tarea_actual.titulo)}`;
      } else if (n?.siguiente) {
        tarea = `libre · sigue ${esc(n.siguiente.id)}`;
      }
      const uso =
        n?.consumo?.max_pct != null ? `${pct(n.consumo.max_pct)}%` : n?.consumo?.confirmado === false ? 'sin confirmar' : id === 'humano' ? '' : 'sin dato';
      return `<li style="--accent:${accent}"><span class="name"><span class="dot"></span>${nombre}</span><span class="chip ${esc(n?.estado ?? '')}">${estado}</span><span class="pct">${esc(uso)}</span><span class="task">${tarea}</span></li>`;
    };
    const ids = ['claude-code', 'cursor', 'codex', 'humano'];
    return `<ul class="m-lines">${ids.map((id) => linea(id, nodos[id] ?? { id, nombre: NOMBRES[id], estado: 'libre' })).join('')}</ul>`;
  }

  bindControls() {
    this.root.querySelector('[data-file]')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) this.loadFile(f);
    });
    this.root.querySelector('[data-demo]')?.addEventListener('click', () => this.loadDemo());
    for (const b of this.root.querySelectorAll('[data-goto]')) b.addEventListener('click', () => this.selectTab(b.dataset.goto));
    this.root.querySelector('[data-reload]')?.addEventListener('click', () => {
      this.forced = true;
      this.origen = 'src';
      this.start();
    });
    this.root.querySelector('[data-proyecto]')?.addEventListener('change', (e) => this.selectProyecto(e.target.value));
    this.root.querySelector('[data-tema]')?.addEventListener('click', (e) => this.cambiarTema(e));
  }

  oscuro() {
    return this.getAttribute('theme') !== 'light';
  }

  etiquetaTema() {
    return this.oscuro() ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
  }

  // Alterna claro/oscuro. Con View Transitions, el tema nuevo se revela en una onda circular que sale
  // del botón (como en otro proyecto); con teclado, movimiento reducido o sin soporte, el cambio es inmediato.
  cambiarTema(e) {
    const nuevo = siguienteTema(this.oscuro());
    const aplicar = () => {
      try {
        localStorage.setItem(TEMA_CLAVE, nuevo);
      } catch {
        /* el tema queda en memoria */
      }
      this.setAttribute('theme', nuevo);
      document.documentElement.dataset.orqTema = nuevo;
      if (this.logo) dibujarLogo(this.logo.canvas, this.logo.datos, 0, nuevo === 'light');
      const b = this.root.querySelector('[data-tema]');
      if (b) {
        b.innerHTML = this.oscuro() ? ICONO_SOL : ICONO_LUNA;
        b.setAttribute('aria-label', this.etiquetaTema());
        b.title = this.etiquetaTema();
      }
    };
    const reducir = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!document.startViewTransition || reducir || esEventoTeclado(e)) return aplicar();
    const caja = e.currentTarget.getBoundingClientRect();
    const x = caja.left + caja.width / 2;
    const y = caja.top + caja.height / 2;
    const radio = radioOnda(x, y, innerWidth, innerHeight);
    const html = document.documentElement;
    estiloOnda();
    html.classList.add('orq-onda');
    const vt = document.startViewTransition(aplicar);
    vt.ready.then(() => {
      html.animate(keyframesOnda(x, y, radio), { duration: ONDA_TEMA_MS, easing: ONDA_TEMA_CURVA, pseudoElement: '::view-transition-new(root)' });
    }).catch(() => {});
    vt.finished.finally(() => html.classList.remove('orq-onda'));
  }

  selectProyecto(id) {
    if (!this.globalRaw || !id || id === this.proyectoId) return;
    if (!(this.globalRaw.proyectos ?? []).some((p) => p.id === id)) return;
    this.proyectoId = id;
    this.state = estadoDesdeGlobal(this.globalRaw, id);
    if (this.hasAttribute('sync-hash')) {
      const h = buildPanelHash({ p: id, tab: this.tab });
      history.replaceState(null, '', h || location.pathname + location.search);
    }
    this.render();
  }

  renderProyectoSelect() {
    const list = this.globalRaw?.proyectos ?? [];
    if (!list.length) return '';
    const opts = list.map((p) => `<option value="${esc(p.id)}"${p.id === this.proyectoId ? ' selected' : ''}>${esc(p.nombre)}</option>`).join('');
    return `
      <label class="proj-pick">
        <span class="sr">Proyecto</span>
        <select data-proyecto aria-label="Proyecto">${opts}</select>
      </label>`;
  }

  renderTokensCard(tokens) {
    if (!tokens) return '';
    const porIa = tokens.por_ia ?? {};
    const filas = ['claude-code', 'cursor', 'codex']
      .filter((id) => porIa[id])
      .map((id) => {
        const u = porIa[id];
        return `<li><span class="name" style="--accent:${ACENTO[id]}">${esc(NOMBRES[id])}</span><span class="num sep"><span>${esc(abreviarMiles(u.total))}</span><span>${esc(abreviarMiles(u.nuevos))} nuevos</span></span></li>`;
      })
      .join('');
    return `
      <section class="panel tokens-card" aria-label="Tokens del proyecto">
        <h2>Tokens</h2>
        <div class="tokens-hero">
          <div class="stat"><b>${esc(abreviarMiles(tokens.total))}</b><span>total</span></div>
          <div class="stat"><b>${esc(abreviarMiles(tokens.nuevos))}</b><span>nuevos</span></div>
        </div>
        ${filas ? `<ul class="tokens-ia">${filas}</ul>` : '<p class="note">Sin desglose por IA.</p>'}
      </section>`;
  }

  // Repos remotos del proyecto (config/proyecto.yaml → repos, ya validados por build-state).
  renderRepos(repos) {
    const lista = (Array.isArray(repos) ? repos : []).filter((r) => String(r?.url ?? '').startsWith('https://github.com/'));
    if (!lista.length) return '';
    return ` · ${lista
      .map((r) => `<a class="repo" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" title="${esc(r.url)}">${esc(r.rol)}${r.visibilidad === 'publico' ? ' (público)' : ''} ↗</a>`)
      .join(' · ')}`;
  }

  renderTop(s) {
    const p = s.proyecto ?? {};
    const avance = pct(s.resumen?.avance_pct);
    const origen = { src: 'en vivo', api: 'en vivo', archivo: 'desde archivo', demo: 'demo' }[this.origen];
    return `
      <header class="top">
        <div>
          <h1>Orquestación</h1>
          ${this.globalRaw ? this.renderProyectoSelect() : ''}
          <div class="proj">${esc(p.nombre ?? '')}${p.fase != null ? ` · fase ${esc(p.fase)}` : ''}${this.renderRepos(p.repos)}</div>
        </div>
        <div class="global" title="Avance promedio de las tareas no canceladas">
          <div class="bar" role="progressbar" aria-label="Avance global" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${avance}"><span style="width:${avance}%"></span></div>
          <span class="num">${avance}%</span>
        </div>
        <div class="meta">
          <span class="sep"><span>${esc(origen)}</span><span>publicado <span data-age>${haceCuanto(s.generado)}</span></span></span>
          ${this.origen === 'archivo' || this.origen === 'demo' ? '<button class="btn" data-reload>Volver a en vivo</button>' : ''}
          ${this.fileButton()}
          <button class="btn btn-tema" data-tema type="button" aria-label="${this.etiquetaTema()}" title="${this.etiquetaTema()}">${this.oscuro() ? ICONO_SOL : ICONO_LUNA}</button>
        </div>
      </header>`;
  }

  renderCenter(n) {
    const avance = pct(n?.avance_pct);
    const r = 38;
    const c = 2 * Math.PI * r;
    const t = n?.tareas ?? {};
    return `
      <article class="node center" data-node="orquestadora" style="--x:${POS.orquestadora[0]}%;--y:${POS.orquestadora[1]}%;--accent:${ACENTO.orquestadora}">
        <svg class="ring" viewBox="0 0 92 92" role="img" aria-label="Avance global ${avance}%">
          <circle class="track" cx="46" cy="46" r="${r}"></circle>
          ${avance > 0 ? `<circle class="val" cx="46" cy="46" r="${r}" stroke-dasharray="${(avance / 100) * c} ${c}"></circle>` : ''}
          <text x="46" y="46">${avance}%</text>
        </svg>
        <h3>Orquestadora</h3>
        <p class="stats sep"><span>${t.total ?? 0} tareas</span><span>${t.hechas ?? 0} hechas</span><span>${t.en_curso ?? 0} en curso</span></p>
        <p class="stats sep"><span>${n?.handoffs_abiertos ?? 0} handoff${n?.handoffs_abiertos === 1 ? '' : 's'} abierto${n?.handoffs_abiertos === 1 ? '' : 's'}</span>${t.sin_dueño ? `<span>${t.sin_dueño} sin dueño</span>` : ''}</p>
      </article>`;
  }

  renderTool(n) {
    const [x, y] = POS[n.id];
    const t = n.tarea_actual;
    const cola = n.cola ?? {};
    const consumo = n.consumo;
    let mini = consumo?.confirmado ? '<span>consumo sin leer</span>' : '<span>límites sin confirmar</span>';
    if (consumo?.max_pct != null) {
      mini = `<span class="chip ${esc(consumo.estado)}" title="Ventana más cargada: ${esc(consumo.ventana_max)}">${pct(consumo.max_pct)}% usado</span>`;
    }
    const entrantes = (n.handoffs_entrantes ?? []).map((h) => `${esc(h.id)} de ${esc(NOMBRES[h.de] ?? h.de)}`).join(', ');
    const body = t
      ? `<div class="task">
           <div class="id"><span>${esc(t.id)}</span>${t.modelo ? `<span class="model">${esc(t.modelo)}${t.esfuerzo ? ` · ${esc(t.esfuerzo)}` : ''}</span>` : ''}</div>
           <div class="title" title="${esc(t.titulo)}">${esc(t.titulo)}</div>
           <div class="row"><div class="bar" role="progressbar" aria-label="Avance de ${esc(t.id)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct(t.avance)}" style="--fill:${ACENTO[n.id]}"><span style="width:${pct(t.avance)}%"></span></div><span class="num">${pct(t.avance)}%</span></div>
         </div>`
      : `<div class="idle">Sin tarea en curso</div>${n.siguiente ? `<div class="next">Sigue: <b>${esc(n.siguiente.id)}</b> ${esc(n.siguiente.titulo)}</div>` : ''}`;
    return `
      <article class="node" data-node="${esc(n.id)}" style="--x:${x}%;--y:${y}%;--accent:${ACENTO[n.id]}">
        <header><span class="dot"></span><h3>${esc(n.nombre)}</h3><span class="chip ${esc(n.estado)}">${esc(ESTADO_NODO[n.estado] ?? n.estado)}</span></header>
        ${body}
        ${entrantes ? `<div class="next">Handoff: ${entrantes}</div>` : ''}
        <footer><span class="sep"><span>${cola.listas ?? 0} en cola</span><span>${cola.hechas ?? 0} hechas</span>${cola.bloqueadas ? `<span>${cola.bloqueadas} bloq.</span>` : ''}</span>${mini}</footer>
      </article>`;
  }

  renderHuman(n) {
    const [x, y] = POS.humano;
    const items = n?.aprobaciones ?? [];
    const lista = items.length
      ? `<ul class="approvals">${items
          .slice(0, 3)
          .map((a) => `<li><span><b>${esc(a.id)}</b> ${esc(a.titulo)}</span><span class="why">${esc(a.motivo)}</span></li>`)
          .join('')}${items.length > 3 ? `<li class="why">y ${items.length - 3} más</li>` : ''}</ul>`
      : '<div class="idle">Nada para aprobar</div>';
    return `
      <article class="node" data-node="humano" style="--x:${x}%;--y:${y}%;--accent:${ACENTO.humano}">
        <header><span class="dot"></span><h3>Humano</h3><span class="chip ${items.length ? 'esperando' : ''}">${items.length ? `${items.length} pendiente${items.length === 1 ? '' : 's'}` : 'Libre'}</span></header>
        ${lista}
      </article>`;
  }

  renderBudget(p) {
    const tools = Object.entries(p?.herramientas ?? {});
    if (!tools.length) return '<section class="panel"><h2>Consumo</h2><p class="pending">Sin config/ai-budget.yaml.</p></section>';
    const filas = tools
      .map(([id, h]) => {
        const ventanas = h.ventanas ?? [];
        const estado =
          h.estado === 'sin-datos'
            ? '<span class="chip">Sin dato</span>'
            : `<span class="chip ${esc(h.estado)}">${esc({ ok: 'OK', aviso: 'Cerca del límite', critico: 'Crítico' }[h.estado] ?? h.estado)}</span>`;
        const cuerpo = !h.limites_confirmados || !ventanas.length
          ? '<p class="pending">Límites sin confirmar: el humano tiene que validarlos en config/ai-budget.yaml.</p>'
          : ventanas
              .map(
                (v) => ventanaHtml(h, v),
              )
              .join('');
        return `
          <div class="tool" style="--accent:${ACENTO[id] ?? 'var(--info)'}">
            <div class="head"><strong>${esc(h.nombre)}</strong><span class="pending">${esc(h.plan ?? '')}</span>${estado}</div>
            ${cuerpo}
          </div>`;
      })
      .join('');
    return `<section class="panel"><div class="row" style="justify-content:space-between"><h2>Consumo</h2><button class="btn" data-goto="consumo">Ver detalle</button></div>${filas}</section>`;
  }

  renderAlerts(alertas) {
    const fuertes = alertas.filter((a) => a.nivel !== 'info');
    const info = alertas.filter((a) => a.nivel === 'info');
    if (!alertas.length) return '';
    return `
      <section class="panel alerts">
        <h2>Alertas</h2>
        ${fuertes.length ? `<ul>${fuertes.map((a) => `<li class="${esc(a.nivel)}">${esc(a.texto)}</li>`).join('')}</ul>` : ''}
        ${info.length ? `<details><summary>${info.length} aviso${info.length === 1 ? '' : 's'} informativo${info.length === 1 ? '' : 's'}</summary><ul>${info.map((a) => `<li>${esc(a.texto)}</li>`).join('')}</ul></details>` : ''}
      </section>`;
  }

  renderLog(eventos) {
    const items = eventos.slice(0, 40);
    return `
      <section class="panel">
        <h2>Eventos</h2>
        ${
          items.length
            ? `<ul class="log">${items
                .map(
                  (e) => `
              <li>
                <time>${fechaCorta(e.fecha)}</time>
                <span class="who sep" style="--accent:${ACENTO[e.actor] ?? 'var(--info)'}"><b>${esc(NOMBRES[e.actor] ?? e.actor ?? 'sin actor')}</b><span>${esc(e.ref)}</span><span>${esc(ESTADO_TAREA[e.tipo] ?? e.tipo)}</span></span>
                ${e.detalle ? `<span class="what">${esc(e.detalle)}</span>` : ''}
              </li>`,
                )
                .join('')}</ul>`
            : '<p class="pending">Todavía no hay eventos.</p>'
        }
      </section>`;
  }

  renderErrors(errores) {
    if (!errores.length) return '';
    return `
      <section class="panel errors">
        <h2>Problemas de formato</h2>
        <ul>${errores.map((e) => `<li>${esc(e.archivo)}: ${esc(e.error)}</li>`).join('')}</ul>
      </section>`;
  }

  // Las aristas se dibujan en píxeles para que no se deformen al cambiar el tamaño.
  drawEdges() {
    const graph = this.root.querySelector('.graph');
    const svg = graph?.querySelector('svg.edges');
    if (!svg || !this.state) return;
    const { width: w, height: h } = graph.getBoundingClientRect();
    if (!w || !h) return;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const at = (id) => [(POS[id][0] / 100) * w, (POS[id][1] / 100) * h];
    const [cx, cy] = at('orquestadora');
    const parts = [
      '<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--c-humano)"/></marker></defs>',
    ];
    for (const a of this.state.aristas ?? []) {
      if (!POS[a.de] || !POS[a.a]) continue;
      const [x1, y1] = at(a.de);
      const [x2, y2] = at(a.a);
      if (a.tipo === 'handoff') {
        // Curva hacia afuera del centro para no tapar la tarjeta de la orquestadora.
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        let dx = mx - cx;
        let dy = my - cy;
        if (Math.hypot(dx, dy) < 10) {
          dx = -(y2 - y1);
          dy = x2 - x1;
        }
        const len = Math.hypot(dx, dy) || 1;
        const k = Math.min(w, h) * 0.22;
        const qx = mx + (dx / len) * k;
        const qy = my + (dy / len) * k;
        parts.push(`<path class="edge handoff" d="M${x1} ${y1} Q${qx} ${qy} ${x2} ${y2}" marker-end="url(#arrow)"><title>${esc(a.handoff)}</title></path>`);
      } else {
        parts.push(`<path class="edge${a.activa ? ' on' : ''}" stroke="${ACENTO[a.a] ?? 'var(--info)'}" d="M${x1} ${y1} L${x2} ${y2}"></path>`);
      }
    }
    svg.innerHTML = parts.join('');
  }
}

if (!customElements.get('orquestacion-panel')) customElements.define('orquestacion-panel', OrquestacionPanel);
