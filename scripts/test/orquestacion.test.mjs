import assert from 'node:assert/strict';
import test from 'node:test';
import {
  abreviarMiles,
  buildPanelHash,
  esEstadoGlobal,
  estadoDesdeGlobal,
  parsePanelHash,
  resolverGraphUrl,
  esEventoTeclado,
  keyframesOnda,
  radioOnda,
  siguienteTema,
} from '../../modules/orquestacion/panel-utils.mjs';

test('abreviarMiles usa coma decimal y M para millones', () => {
  assert.equal(abreviarMiles(1_200_000), '1,2 M');
  assert.equal(abreviarMiles(10_500), '10,5 k');
  assert.equal(abreviarMiles(9999), '9.999');
});

test('parsePanelHash y buildPanelHash conservan proyecto y solapa', () => {
  assert.deepEqual(parsePanelHash('#p=kit'), { p: 'kit', tab: null });
  assert.deepEqual(parsePanelHash('#consumo'), { p: null, tab: 'consumo' });
  assert.deepEqual(parsePanelHash('#p=notas&tab=codigo'), { p: 'notas', tab: 'codigo' });
  assert.equal(buildPanelHash({ p: 'kit', tab: 'consumo' }), '#p=kit&tab=consumo');
  assert.equal(buildPanelHash({ tab: 'orquestacion' }), '');
});

test('estadoDesdeGlobal mezcla presupuesto y tokens del proyecto', () => {
  const global = {
    generado: '2026-10-04T12:00:00.000Z',
    presupuesto: { herramientas: {} },
    proyectos: [
      { id: 'a', nombre: 'Proyecto A', estado: { resumen: { avance_pct: 10 } }, tokens: { total: 100, nuevos: 40, por_ia: {} } },
      { id: 'b', nombre: 'Proyecto B', estado: { resumen: { avance_pct: 90 } }, tokens: { total: 200, nuevos: 80, por_ia: {} } },
    ],
  };
  assert.ok(esEstadoGlobal(global));
  const v = estadoDesdeGlobal(global, 'b');
  assert.equal(v.resumen.avance_pct, 90);
  assert.equal(v.tokens.total, 200);
  assert.equal(v.generado, global.generado);
  assert.equal(v.proyecto.nombre, 'Proyecto B');
});

test('URL del grafo en Pages ra?z y panel local; fallback est?tico conserva su base', () => {
  for (const baseURI of ['https://panel.test/', 'http://localhost:4173/modules/orquestacion/']) {
    const url = new URL(resolverGraphUrl('api/grafo/kit', '../../orchestration-state.json', baseURI, 'v1'));
    assert.equal(url.pathname, '/api/grafo/kit');
    assert.equal(url.searchParams.get('v'), 'v1');
    assert.equal(new URL(resolverGraphUrl('api/grafo/otro', null, baseURI)).pathname, '/api/grafo/otro');
  }
  assert.equal(new URL(resolverGraphUrl('grafo/graph.html', './orchestration-state.json', 'https://panel.test/')).pathname, '/grafo/graph.html');
  assert.equal(new URL(resolverGraphUrl('graphify-out/graph.html', '../../orchestration-state.json', 'http://localhost/modules/orquestacion/')).pathname, '/graphify-out/graph.html');
});

test('onda de tema: alterna, cubre la ventana desde el botón y no anima desde el teclado', () => {
  assert.equal(siguienteTema(true), 'light');
  assert.equal(siguienteTema(false), 'dark');
  assert.equal(radioOnda(0, 0, 300, 400), 500);
  assert.equal(radioOnda(150, 200, 300, 400), 250);
  assert.deepEqual(keyframesOnda(10, 20, 99.2).clipPath, ['circle(0px at 10px 20px)', 'circle(100px at 10px 20px)']);
  assert.equal(esEventoTeclado({ type: 'click', detail: 0 }), true);
  assert.equal(esEventoTeclado({ type: 'click', detail: 1 }), false);
  assert.equal(esEventoTeclado({ type: 'keydown' }), true);
});
