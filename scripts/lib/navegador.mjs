// Qué navegador usa scripts/recorrer.mjs: el Chrome instalado (channel 'chrome') y, si no, el Chromium que ya bajó
// Playwright en ms-playwright. Nunca descarga nada: si no hay ninguno, dice cómo resolverlo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SIN_NAVEGADOR = 'no hay navegador: instalá Google Chrome o corré `npx playwright install chromium`';
export const SIN_PLAYWRIGHT = 'no está instalado playwright: corré npm install en la raíz (con PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 para no bajar navegadores)';

// Donde Playwright guarda los navegadores que baja.
export function carpetaMsPlaywright({ env = process.env, plataforma = process.platform, home = os.homedir() } = {}) {
  const propia = env.PLAYWRIGHT_BROWSERS_PATH;
  if (propia && propia !== '0') return path.resolve(propia);
  if (plataforma === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'ms-playwright');
  if (plataforma === 'darwin') return path.join(home, 'Library', 'Caches', 'ms-playwright');
  return path.join(home, '.cache', 'ms-playwright');
}

const EJECUTABLES = {
  win32: ['chrome.exe'],
  linux: ['chrome'],
  darwin: [path.join('Chromium.app', 'Contents', 'MacOS', 'Chromium'), path.join('Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing')],
};

// El ejecutable del chromium-N más nuevo que haya en `base`, o null.
export function chromiumLocal({ base = carpetaMsPlaywright(), plataforma = process.platform } = {}) {
  let ents;
  try {
    ents = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return null;
  }
  const versiones = ents
    .filter((e) => e.isDirectory() && /^chromium-\d+$/.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
  const nombres = EJECUTABLES[plataforma] ?? EJECUTABLES.linux;
  for (const v of versiones) {
    let hijos;
    try {
      hijos = fs.readdirSync(path.join(base, v), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const h of hijos.filter((x) => x.isDirectory() && x.name.startsWith('chrome-'))) {
      for (const n of nombres) {
        const f = path.join(base, v, h.name, n);
        if (fs.existsSync(f)) return f;
      }
    }
  }
  return null;
}

// `importar` se inyecta en los tests.
export async function cargarPlaywright(importar = () => import('playwright')) {
  let mod;
  try {
    mod = await importar();
  } catch (e) {
    throw new Error(`${SIN_PLAYWRIGHT} (${e.message})`);
  }
  const chromium = mod.chromium ?? mod.default?.chromium;
  if (!chromium) throw new Error(SIN_PLAYWRIGHT);
  return chromium;
}

// Devuelve { navegador, descripcion }. Siempre headless y sin perfil del humano.
export async function lanzarNavegador(chromium, { base, plataforma = process.platform, headless = true } = {}) {
  try {
    const navegador = await chromium.launch({ channel: 'chrome', headless });
    return { navegador, descripcion: 'Google Chrome instalado (channel chrome)' };
  } catch {
    // sigue con el Chromium que bajó Playwright
  }
  const exe = chromiumLocal({ base, plataforma });
  if (exe) {
    try {
      const navegador = await chromium.launch({ executablePath: exe, headless });
      return { navegador, descripcion: `Chromium de ms-playwright (${exe})` };
    } catch {
      // cae al error claro
    }
  }
  throw new Error(SIN_NAVEGADOR);
}
