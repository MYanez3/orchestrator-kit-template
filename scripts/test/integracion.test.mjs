import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOJIBAKE, dependenciasNuevas, revisarCodificacion, revisarDependencias } from '../lib/integracion.mjs';

// K-001: lector falso de `git show <ref>:<archivo>` (null = no existe en ese ref).
const lector = (antes, despues) => (ref, rel) => ((ref === 'HEAD' ? antes : despues)[rel] ?? null);

test('K-001: package.json en una subcarpeta cuenta como dependencia nueva', () => {
  const r = revisarDependencias(['web/package.json', 'web/app.js'], lector({}, {
    'web/package.json': JSON.stringify({ dependencies: { next: '15.0.0' }, devDependencies: { eslint: '^9' } }),
  }));
  assert.deepEqual(r.nuevas, ['next@15.0.0 (web/package.json)', 'eslint@^9 (web/package.json)']);
  assert.deepEqual(r.aMano, ['web']);
  assert.equal(r.raiz, false);
});

test('K-001: el package.json de la raíz se informa como siempre y lo instala el despachador', () => {
  const r = revisarDependencias(['package.json'], lector(
    { 'package.json': '{"dependencies":{"a":"1"}}' },
    { 'package.json': '{"dependencies":{"a":"1","b":"2"}}' },
  ));
  assert.deepEqual(r.nuevas, ['b@2']);
  assert.deepEqual(r.aMano, []);
  assert.equal(r.raiz, true);
});

test('K-001: pyproject.toml (PEP 621, extras, grupos y poetry) y requirements*.txt', () => {
  const pyproject = `[build-system]
requires = ["hatchling"]

[project]
name = "engine"
requires-python = ">=3.11,<3.13"
dependencies = [
  "fastapi>=0.115",   # API
  "uvicorn[standard]>=0.30",
  'psycopg[binary]',
]

[project.optional-dependencies]
dev = ["pytest>=8"]

[tool.poetry.dependencies]
httpx = { version = "^0.27" }

[tool.ruff]
line-length = 100
`;
  const r = revisarDependencias(['engine/pyproject.toml', 'engine/requirements-dev.txt'], lector(
    { 'engine/requirements-dev.txt': 'pytest>=8\n' },
    { 'engine/pyproject.toml': pyproject, 'engine/requirements-dev.txt': '# dev\npytest>=8\nruff==0.6.0\n' },
  ));
  assert.deepEqual(r.nuevas.sort(), [
    'fastapi>=0.115 (engine/pyproject.toml)',
    'hatchling (engine/pyproject.toml)',
    'httpx = { version = "^0.27" } (engine/pyproject.toml)',
    'psycopg[binary] (engine/pyproject.toml)',
    'pytest>=8 (engine/pyproject.toml)',
    'ruff==0.6.0 (engine/requirements-dev.txt)',
    'uvicorn[standard]>=0.30 (engine/pyproject.toml)',
  ]);
  assert.deepEqual(r.aMano, ['engine']);
});

test('K-001: cambiar solo la config de pyproject.toml no frena; tocar un lockfile sí', () => {
  const antes = '[project]\ndependencies = ["fastapi"]\n[tool.ruff]\nline-length = 88\n';
  const despues = '[project]\ndependencies = ["fastapi"]\n[tool.ruff]\nline-length = 100\n';
  assert.deepEqual(revisarDependencias(['pyproject.toml'], lector({ 'pyproject.toml': antes }, { 'pyproject.toml': despues })).nuevas, []);
  const lock = revisarDependencias(['web/package-lock.json'], lector({}, { 'web/package-lock.json': '{}' }));
  assert.deepEqual(lock.nuevas, ['lockfile cambiado (web/package-lock.json)']);
  assert.deepEqual(revisarDependencias(['node_modules/x/package.json'], lector({}, { 'node_modules/x/package.json': '{"dependencies":{"y":"1"}}' })).nuevas, []);
});

// Simula lo que hace PowerShell 5.1: leer UTF-8 como Windows-1252 y volver a guardarlo en UTF-8.
const CP1252 = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178];
const romper = (s) => [...Buffer.from(s, 'utf8')].map((b) => String.fromCodePoint(b >= 0x80 && b < 0xa0 ? CP1252[b - 0x80] : b)).join('');

test('dependenciasNuevas: agregadas o con versión cambiada, en todas las secciones', () => {
  const antes = { dependencies: { a: '1.0.0' }, devDependencies: { b: '^2' } };
  const despues = { dependencies: { a: '1.0.0', pdfjs: '^4.0.0' }, devDependencies: { b: '^3' }, scripts: { x: 'y' } };
  assert.deepEqual(dependenciasNuevas(antes, despues), ['pdfjs@^4.0.0', 'b@^3']);
  assert.deepEqual(dependenciasNuevas(antes, antes), []);
});

test('codificación: saca el BOM y repara las tildes rotas', () => {
  const original = '---\ntitulo: Índice de acá\n---\nPostulación — “ok”\nsin tildes\n';
  const roto = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(romper(original), 'utf8')]);
  assert.match(roto.toString('utf8'), MOJIBAKE);
  const r = revisarCodificacion(roto);
  assert.equal(r.bom, true);
  assert.equal(r.sinReparar, 0);
  assert.equal(r.texto.toString('utf8'), original);
});

test('codificación: no toca texto sano, binarios ni mojibake que ya estaba en main', () => {
  assert.equal(revisarCodificacion(Buffer.from('Índice — ñandú\n')).texto, null);
  assert.equal(revisarCodificacion(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0xc3, 0x83])).texto, null);
  const viejo = Buffer.from(romper('acá\n'), 'utf8');
  assert.equal(revisarCodificacion(viejo, viejo).texto, null);
});

test('codificación: una línea que mezcla tildes sanas y rotas no se adivina', () => {
  const linea = `ñ ${romper('á')}\n`; // la ñ sana, vuelta a bytes, no es UTF-8 válido → no se puede deshacer sin perder
  const r = revisarCodificacion(Buffer.from(linea, 'utf8'));
  assert.equal(r.sinReparar, 1);
  assert.equal(r.reparadas, 0);
});
