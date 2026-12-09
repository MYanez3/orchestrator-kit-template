// Logo del instalador: el avatar del autor en ASCII a color, armado al momento para la terminal de quien lo corre.
//
// scripts/assets/logo.png es la imagen base (RGB = color, A = 0 fondo y 1..255 = tinta, con los bordes ya marcados) y
// scripts/assets/logo-glifos.json la forma de cada carácter en una grilla de 4×8. Cada celda de la terminal se
// mide en esa grilla y lleva el carácter de forma más parecida, con el color promedio de la celda (como la skill
// ascii-shader-tsx: luminancia BT.709, rampa de caracteres y color de la fuente, pero sin canvas).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');

// PNG de 8 bits RGBA sin entrelazar (el que genera el kit).
export function leerPng(archivo) {
  const b = fs.readFileSync(archivo);
  let p = 8, w = 0, h = 0, ok = false;
  const idat = [];
  while (p < b.length) {
    const len = b.readUInt32BE(p), tipo = b.toString('ascii', p + 4, p + 8), d = b.subarray(p + 8, p + 8 + len);
    if (tipo === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ok = d[8] === 8 && d[9] === 6 && d[12] === 0; }
    if (tipo === 'IDAT') idat.push(d);
    if (tipo === 'IEND') break;
    p += 12 + len;
  }
  if (!ok) throw new Error(`${archivo}: se espera un PNG RGBA de 8 bits sin entrelazar`);
  const raw = zlib.inflateSync(Buffer.concat(idat)), st = w * 4, px = Buffer.alloc(h * st);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)], o = y * (st + 1) + 1;
    for (let x = 0; x < st; x++) {
      const a = x >= 4 ? px[y * st + x - 4] : 0, u = y ? px[(y - 1) * st + x] : 0, c = x >= 4 && y ? px[(y - 1) * st + x - 4] : 0;
      let v = raw[o + x];
      if (f === 1) v += a; else if (f === 2) v += u; else if (f === 3) v += (a + u) >> 1;
      else if (f === 4) { const q = a + u - c, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      px[y * st + x] = v & 255;
    }
  }
  return { w, h, px };
}

// Qué colores entiende la terminal: 'truecolor', '256' o null (sin color).
export function modoColor(env = process.env, tty = Boolean(process.stdout.isTTY), plataforma = process.platform) {
  if (!tty || env.NO_COLOR) return null;
  if (/truecolor|24bit/i.test(env.COLORTERM ?? '') || env.WT_SESSION || env.TERM_PROGRAM || plataforma === 'win32') return 'truecolor';
  return '256';
}

// Tamaño según la terminal: entra a lo ancho y, si se puede, a lo alto junto con el banner (≈ 8 líneas).
export function columnasPara(ancho = 80, alto = 40, proporcion = 1.21) {
  const porAncho = ancho - 4, porAlto = Math.floor((alto - 9) / (proporcion * 0.5));
  return Math.max(24, Math.min(96, porAncho, Math.max(40, porAlto)));
}

const a256 = ([r, g, b]) => {
  const n = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.round((v - 35) / 40));
  return 16 + 36 * n(r) + 6 * n(g) + n(b);
};

// Devuelve el logo como texto. columnas: ancho en caracteres. color: 'truecolor' | '256' | null.
// aspecto: ancho/alto de una celda de la terminal (0,5 en casi todas).
export function logoAscii({ columnas = 72, color = null, aspecto = 0.5 } = {}) {
  const base = path.join(ASSETS, 'logo.png'), tabla = path.join(ASSETS, 'logo-glifos.json');
  if (!fs.existsSync(base) || !fs.existsSync(tabla)) return '';
  const { w, h, px } = leerPng(base);
  const glifos = Object.entries(JSON.parse(fs.readFileSync(tabla, 'utf8')));
  const sx = w / (columnas * 4), sy = sx * (0.5 / aspecto);           // subcelda de 4×8 por carácter
  const filas = Math.max(1, Math.floor(h / (sy * 8)));
  const celdas = [];
  for (let cy = 0; cy < filas; cy++) {
    const fila = [];
    for (let cx = 0; cx < columnas; cx++) {
      const tinta = new Float32Array(32);
      let R = 0, G = 0, B = 0, n = 0, total = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 4; i++) {
        const x0 = Math.floor((cx * 4 + i) * sx), x1 = Math.max(x0 + 1, Math.floor((cx * 4 + i + 1) * sx));
        const y0 = Math.floor((cy * 8 + j) * sy), y1 = Math.max(y0 + 1, Math.floor((cy * 8 + j + 1) * sy));
        let s = 0, m = 0;
        for (let y = y0; y < Math.min(y1, h); y++) for (let x = x0; x < Math.min(x1, w); x++) {
          const k = (y * w + x) * 4, a = px[k + 3]; m++;
          if (!a) continue;
          s += (a - 1) / 254; R += px[k]; G += px[k + 1]; B += px[k + 2]; n++;
        }
        total += m; tinta[j * 4 + i] = m ? s / m : 0;
      }
      if (!n || n < total * 0.06) { fila.push(null); continue; }
      let mejor = ' ', dmin = Infinity;
      for (const [c, v] of glifos) {
        let d = 0;
        for (let i = 0; i < 32; i++) { const e = tinta[i] - v[i]; d += e * e; }
        if (d < dmin) { dmin = d; mejor = c; }
      }
      const rgb = [R / n, G / n, B / n];
      if (mejor === ' ') {
        // Negro sólido sin forma: puntos tenues para que no se pierda la silueta.
        fila.push(n > total * 0.85 ? { c: (cx + cy) % 2 ? '.' : ':', rgb: rgb.map((v) => Math.round(v * 0.85)) } : null);
      } else {
        const f = Math.min(1.25, 255 / Math.max(...rgb, 1));
        fila.push({ c: mejor, rgb: rgb.map((v) => Math.round(Math.min(255, v * Math.max(1, f * 0.85)))) });
      }
    }
    celdas.push(fila);
  }
  // Sin filas ni columnas vacías en los bordes.
  const usada = (f) => f.some(Boolean);
  while (celdas.length && !usada(celdas[0])) celdas.shift();
  while (celdas.length && !usada(celdas.at(-1))) celdas.pop();
  let ini = Infinity, fin = -1;
  for (const f of celdas) f.forEach((c, i) => { if (c) { ini = Math.min(ini, i); fin = Math.max(fin, i); } });
  return celdas.map((f) => {
    let s = '', antes = '';
    for (const c of f.slice(ini, fin + 1)) {
      if (!c) { s += ' '; continue; }
      if (color) {
        const cod = color === '256' ? `38;5;${a256(c.rgb)}` : `38;2;${c.rgb.join(';')}`;
        if (cod !== antes) { s += `\x1b[${cod}m`; antes = cod; }
      }
      s += c.c;
    }
    return s.replace(/ +$/, '') + (color ? '\x1b[0m' : '');
  }).join('\n');
}
