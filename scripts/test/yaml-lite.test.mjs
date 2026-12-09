import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatScalar, parseYaml } from '../lib/yaml-lite.mjs';

test('mapas anidados, escalares y comentarios', () => {
  const y = parseYaml(`
# comentario
version: 1
umbrales:
  aviso_pct: 70   # inline
  critico_pct: 90
url: https://cursor.com/docs#pools
fecha: 2026-10-03 11:30
dueño: cursor
vacio:
flag: true
nada: null
`);
  assert.deepEqual(y, {
    version: 1,
    umbrales: { aviso_pct: 70, critico_pct: 90 },
    url: 'https://cursor.com/docs#pools',
    fecha: '2026-10-03 11:30',
    dueño: 'cursor',
    vacio: null,
    flag: true,
    nada: null,
  });
});

test('listas inline y en bloque, incluidas listas de mapas', () => {
  const y = parseYaml(`
depende_de: [T-001, "T-002"]
vacia: []
ventanas:
  - id: sesion_5h
    consumo_pct: 12
  - id: semanal
    consumo_pct: 40
cosas:
- uno
- 2
`);
  assert.deepEqual(y.depende_de, ['T-001', 'T-002']);
  assert.deepEqual(y.vacia, []);
  assert.deepEqual(y.ventanas, [
    { id: 'sesion_5h', consumo_pct: 12 },
    { id: 'semanal', consumo_pct: 40 },
  ]);
  assert.deepEqual(y.cosas, ['uno', 2]);
});

test('texto entre comillas conserva # y dos puntos', () => {
  const y = parseYaml(`a: "hola # no es comentario: ok"\nb: 'it''s'`);
  assert.equal(y.a, 'hola # no es comentario: ok');
  assert.equal(y.b, "it's");
});

test('errores claros', () => {
  assert.throws(() => parseYaml('a: 1\n\tb: 2'), /tabs/);
  assert.throws(() => parseYaml('a: |\n  texto'), /bloques/);
  assert.throws(() => parseYaml('a: 1\na: 2'), /repetida/);
  assert.throws(() => parseYaml('a: 1\n   b: 2'), /indentación/);
});

test('formatScalar produce valores que se vuelven a leer igual', () => {
  for (const v of ['Composer 2.5', 'gpt-6.1-sol', 'a: b', '# x', 'true', '42', '', null, 3, false, ['T-001', 'T-002']]) {
    assert.deepEqual(parseYaml(`k: ${formatScalar(v)}`).k, v);
  }
});

test('lista inline en JSON conserva comas y comillas; sin comillas sigue el parser propio', () => {
  const d = parseYaml('a: ["uno, dos", "dice \\"hola\\"", 3]\nb: [x, y z, 2026-10-04]\n');
  assert.deepEqual(d.a, ['uno, dos', 'dice "hola"', 3]);
  assert.deepEqual(d.b, ['x', 'y z', '2026-10-04']);
  // Ida y vuelta con formatScalar.
  assert.deepEqual(parseYaml(`c: ${formatScalar(['coma, adentro', 'ok'])}\n`).c, ['coma, adentro', 'ok']);
});
