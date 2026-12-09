import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { archivoDatos, cargarDatos, completar, hallazgos, tokenizar } from '../marcadores.mjs';
import { KIT_ROOT } from '../lib/kit.mjs';

// Datos ficticios.
const DATOS = [
  { clave: 'NOMBRE_COMPLETO', variantes: ['Julián Pérez', 'Perez Julian'] },
  { clave: 'NOMBRE', variantes: ['Julián'] },
  { clave: 'EMAIL', variantes: ['julian.perez@ejemplo.com'] },
  { clave: 'TELEFONO', variantes: ['+54 9 11 5555-0000'] },
  { clave: 'ANA', variantes: ['Ana'] },
];

test('tokenizar: ignora mayúsculas, tildes y espacios; prioriza la variante más larga', () => {
  const { texto, conteo } = tokenizar('JULIAN   PEREZ escribió a Julian.Perez@Ejemplo.com.\nFirma: Julián\nTel +54 9 11 5555-0000', DATOS);
  assert.equal(texto, '{{NOMBRE_COMPLETO}} escribió a {{EMAIL}}.\nFirma: {{NOMBRE}}\nTel {{TELEFONO}}');
  assert.deepEqual(conteo, { NOMBRE_COMPLETO: 1, EMAIL: 1, NOMBRE: 1, TELEFONO: 1 });
});

test('tokenizar respeta bordes de palabra', () => {
  assert.equal(tokenizar('Banana y Ana', DATOS).texto, 'Banana y {{ANA}}');
});

test('completar usa la primera variante y avisa marcadores desconocidos', () => {
  const r = completar('Hola {{NOMBRE_COMPLETO}} <{{EMAIL}}> {{OTRO}}', DATOS);
  assert.equal(r.texto, 'Hola Julián Pérez <julian.perez@ejemplo.com> {{OTRO}}');
  assert.deepEqual(r.desconocidas, ['OTRO']);
});

test('ida y vuelta: completar(tokenizar(x)) conserva el texto', () => {
  const original = 'Julián Pérez — julian.perez@ejemplo.com — +54 9 11 5555-0000';
  assert.equal(completar(tokenizar(original, DATOS).texto, DATOS).texto, original);
});

test('hallazgos informa línea y clave, nunca el valor', () => {
  const h = hallazgos('ok\nmail: julian.perez@ejemplo.com\n', DATOS);
  assert.deepEqual(h, [{ linea: 2, clave: 'EMAIL' }]);
});

test('CLI: completar no escribe fuera de private/ y el hook frena commits con datos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-m-'));
  fs.mkdirSync(path.join(dir, 'private'));
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  for (const f of ['marcadores.mjs', 'lib/kit.mjs', 'lib/yaml-lite.mjs']) {
    fs.copyFileSync(path.join(KIT_ROOT, 'scripts', f), path.join(dir, 'scripts', f));
  }
  fs.writeFileSync(path.join(dir, 'private', 'datos.yaml'), 'EMAIL: julian.perez@ejemplo.com\nNOMBRE_COMPLETO: [Julián Pérez]\n');
  fs.writeFileSync(path.join(dir, 'private', 'cv.md'), '# Julián Pérez\ncontacto: julian.perez@ejemplo.com\n');
  const env = { ...process.env };
  delete env.ORQ_ROOT;
  const node = (...a) =>
    spawnSync(process.execPath, [path.join(dir, 'scripts', 'marcadores.mjs'), ...a], { cwd: dir, encoding: 'utf8', env });

  const t = node('tokenizar', 'private/cv.md');
  assert.equal(t.status, 0, t.stderr);
  assert.doesNotMatch(t.stdout + t.stderr, /julian|Julián/i); // el script nunca imprime valores
  assert.equal(fs.readFileSync(path.join(dir, 'seguro', 'cv.md'), 'utf8'), '# {{NOMBRE_COMPLETO}}\ncontacto: {{EMAIL}}\n');

  assert.notEqual(node('completar', 'seguro/cv.md', '--salida', 'seguro/cv-real.md').status, 0);
  assert.equal(node('completar', 'seguro/cv.md').status, 0);
  assert.match(fs.readFileSync(path.join(dir, 'private', 'salida', 'cv.md'), 'utf8'), /Julián Pérez/);

  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  assert.equal(node('instalar-hook').status, 0);
  fs.writeFileSync(path.join(dir, 'nota.md'), 'escribile a julian.perez@ejemplo.com\n');
  git('add', 'nota.md');
  const commit = spawnSync('git', ['commit', '-qm', 'x'], { cwd: dir, encoding: 'utf8', env });
  assert.notEqual(commit.status, 0);
  assert.match(commit.stdout + commit.stderr, /nota\.md:1 contiene EMAIL/);
  assert.doesNotMatch(commit.stdout + commit.stderr, /julian\.perez/);

  fs.writeFileSync(path.join(dir, 'nota.md'), 'escribile a {{EMAIL}}\n');
  git('add', 'nota.md');
  assert.equal(spawnSync('git', ['commit', '-qm', 'x'], { cwd: dir, env }).status, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rendimiento: buscar en 1 MB de texto tarda menos de 3 s (antes crecía al cuadrado)', () => {
  const datos = [{ clave: 'EMAIL', variantes: ['ana.perez@example.com'] }];
  const texto = `${'lorem  ipsum dolor sit amet, consectetur\n'.repeat(25000)} ana.perez@example.com`;
  const t0 = Date.now();
  const h = hallazgos(texto, datos);
  assert.ok(Date.now() - t0 < 3000, `tardó ${Date.now() - t0} ms`);
  assert.equal(h.length, 1);
});

test('dónde están los datos: ORQ_DATOS, después private/ del proyecto, después ~/.orq (uno para todos)', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-d-'));
  const proyecto = path.join(base, 'proyecto');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(proyecto, 'private'), { recursive: true });
  fs.mkdirSync(path.join(home, '.orq'), { recursive: true });
  const previo = process.env.ORQ_DATOS;
  delete process.env.ORQ_DATOS;
  try {
    assert.equal(archivoDatos(proyecto, home), null);
    fs.writeFileSync(path.join(home, '.orq', 'datos.yaml'), 'EMAIL: a@example.com\n');
    assert.equal(archivoDatos(proyecto, home), path.join(home, '.orq', 'datos.yaml'));
    fs.writeFileSync(path.join(proyecto, 'private', 'datos.yaml'), 'EMAIL: b@example.com\n');
    assert.equal(archivoDatos(proyecto, home), path.join(proyecto, 'private', 'datos.yaml'));
    process.env.ORQ_DATOS = path.join(home, '.orq', 'datos.yaml');
    assert.equal(archivoDatos(proyecto, home), path.join(home, '.orq', 'datos.yaml'));
  } finally {
    if (previo === undefined) delete process.env.ORQ_DATOS;
    else process.env.ORQ_DATOS = previo;
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('dos niveles: formato con secciones; el formato viejo sin secciones es todo sensible', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-n-'));
  const nuevo = path.join(base, 'nuevo.yaml');
  fs.writeFileSync(nuevo, 'sensibles:\n  EMAIL: ana.ejemplo@example.com\n  DNI: null\npublicos:\n  NOMBRE_COMPLETO: [Ana Ejemplo]\n');
  assert.deepEqual(cargarDatos(nuevo).map((d) => [d.clave, d.nivel]), [['EMAIL', 'sensible'], ['NOMBRE_COMPLETO', 'publico']]);
  const viejo = path.join(base, 'viejo.yaml');
  fs.writeFileSync(viejo, 'EMAIL: ana.ejemplo@example.com\nNOMBRE_COMPLETO: [Ana Ejemplo]\n');
  assert.ok(cargarDatos(viejo).every((d) => d.nivel === 'sensible'));
  fs.rmSync(base, { recursive: true, force: true });
});

test('CLI con niveles: tokenizar tapa solo sensibles (--todo tapa todo); verificar avisa por públicos y frena por sensibles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-nv-'));
  fs.mkdirSync(path.join(dir, 'private'));
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  for (const f of ['marcadores.mjs', 'lib/kit.mjs', 'lib/yaml-lite.mjs']) fs.copyFileSync(path.join(KIT_ROOT, 'scripts', f), path.join(dir, 'scripts', f));
  const datos = path.join(dir, 'fuera-del-repo.yaml'); // como ~/.orq/datos.yaml: llega por ORQ_DATOS
  fs.writeFileSync(datos, 'sensibles:\n  EMAIL: ana.ejemplo@example.com\npublicos:\n  NOMBRE_COMPLETO: [Ana Ejemplo]\n');
  fs.writeFileSync(path.join(dir, 'private', 'cv.md'), '# Ana Ejemplo\ncontacto: ana.ejemplo@example.com\n');
  const env = { ...process.env, ORQ_DATOS: datos };
  delete env.ORQ_ROOT;
  const node = (...a) => spawnSync(process.execPath, [path.join(dir, 'scripts', 'marcadores.mjs'), ...a], { cwd: dir, encoding: 'utf8', env });

  assert.equal(node('tokenizar', 'private/cv.md').status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'seguro', 'cv.md'), 'utf8'), '# Ana Ejemplo\ncontacto: {{EMAIL}}\n');
  assert.equal(node('tokenizar', 'private/cv.md', '--todo').status, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'seguro', 'cv.md'), 'utf8'), '# {{NOMBRE_COMPLETO}}\ncontacto: {{EMAIL}}\n');

  fs.writeFileSync(path.join(dir, 'readme.md'), 'Hecho por Ana Ejemplo\n');
  const publico = node('verificar', 'readme.md');
  assert.equal(publico.status, 0, 'un dato público no frena');
  assert.match(publico.stdout, /NOMBRE_COMPLETO \(público: solo aviso\)/);
  assert.notEqual(node('verificar', 'readme.md', '--estricto').status, 0, 'con --estricto sí frena');
  fs.writeFileSync(path.join(dir, 'readme.md'), 'mail: ana.ejemplo@example.com\n');
  const sensible = node('verificar', 'readme.md');
  assert.notEqual(sensible.status, 0, 'un dato sensible frena');
  assert.doesNotMatch(sensible.stdout + sensible.stderr, /ana\.ejemplo/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('K-001: tokenizar tapa claves de API (también con "_" escapado) y la heurística no marca fechas, versiones ni hashes', async () => {
  const { taparSecretos, secretosEn, numerosSospechosos } = await import('../marcadores.mjs');
  const groq = `gsk${'_'}${'a1B2'.repeat(10)}`; // armada en partes: el archivo no tiene una clave literal
  const r = taparSecretos(`clave: ${groq}\nmarkdown: ${groq.replace('_', '\_')}\n`);
  assert.equal(r.n, 2);
  assert.doesNotMatch(r.texto, /gsk/);
  assert.equal(secretosEn(`x ${groq}`)[0].soloAviso, false);
  assert.deepEqual(numerosSospechosos('migración 20260908202302_add, versión 26.825.51511, hash 43b73823548191a9f, fecha 2026-08-30 20:48, líneas 2188..2345, corte 202609111801'), []);
  assert.deepEqual(numerosSospechosos('tel +54 9 11 5555-0000 y DNI 40.123.456'), ['+54 9 11 5555-0000', '40.123.456']);
  assert.equal(completar('x {{CLAVE_API}}', DATOS).texto, 'x {{CLAVE_API}}', 'una clave tapada no se completa');
});
