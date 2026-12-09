import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { auditarDist, auditarTextoPublicable, buildWeb, resolverGraphify } from '../build-web.mjs';
import { KIT_ROOT } from '../lib/kit.mjs';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-web-'));
  for (const d of ['tasks', 'handoffs', 'config']) fs.mkdirSync(path.join(dir, d));
  fs.copyFileSync(path.join(KIT_ROOT, 'tasks', '_plantilla.md'), path.join(dir, 'tasks', '_plantilla.md'));
  fs.copyFileSync(path.join(KIT_ROOT, 'handoffs', '_plantilla.md'), path.join(dir, 'handoffs', '_plantilla.md'));
  fs.writeFileSync(
    path.join(dir, 'config', 'ai-budget.yaml'),
    `umbrales:
  aviso_pct: 70
  critico_pct: 90
herramientas:
  cursor:
    plan: Pro
    limites_confirmados: false
    ventanas: []
`,
  );
  return dir;
}

/** Grafo mínimo en graphify-out/ para tests sin invocar el CLI real. */
function sembrarGrafo(root) {
  const dir = path.join(root, 'graphify-out');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify({ nodes: [], links: [] }));
  fs.writeFileSync(path.join(dir, 'graph.html'), '<!DOCTYPE html><html><body>grafo-test</body></html>');
}

function servirEstático(root) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === '/') pathname = '/index.html';
      const file = path.resolve(root, `.${pathname}`);
      if (!file.startsWith(path.resolve(root) + path.sep) && file !== path.resolve(root)) {
        res.writeHead(403);
        return res.end('prohibido');
      }
      fs.readFile(file, (err, data) => {
        if (err) {
          res.writeHead(404);
          return res.end('no encontrado');
        }
        const ext = path.extname(file);
        const type =
          ext === '.html'
            ? 'text/html; charset=utf-8'
            : ext === '.js'
              ? 'text/javascript; charset=utf-8'
              : ext === '.json'
                ? 'application/json'
                : 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
    server.on('error', reject);
  });
}

test('build:web genera dist/ con panel, grafo y pasa auditoría', () => {
  const root = fixture();
  const outDir = path.join(root, 'dist');
  const { state } = buildWeb({ root, outDir, quiet: true, generarGrafo: sembrarGrafo });

  assert.ok(fs.existsSync(path.join(outDir, 'index.html')));
  assert.ok(fs.existsSync(path.join(outDir, 'orquestacion.js')));
  assert.ok(fs.existsSync(path.join(outDir, 'orchestration-state.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'grafo', 'graph.html')));
  assert.equal(state.errores.length, 0);
  assert.equal(state.codigo?.html, 'grafo/graph.html');

  const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
  assert.match(html, /src="\.\/orchestration-state\.json"/);

  assert.deepEqual(auditarDist(outDir), []);
});

test('build:web sin grafo (--sin-grafo) no exige Graphify', () => {
  const root = fixture();
  const outDir = path.join(root, 'dist');
  buildWeb({
    root,
    outDir,
    quiet: true,
    sinGrafo: true,
    generarGrafo: () => {
      throw new Error('no debería llamarse');
    },
  });
  assert.ok(!fs.existsSync(path.join(outDir, 'grafo', 'graph.html')));
});

test('build:web falla con mensaje claro si Graphify no genera el grafo', () => {
  const root = fixture();
  const outDir = path.join(root, 'dist');
  assert.throws(
    () =>
      buildWeb({
        root,
        outDir,
        quiet: true,
        generarGrafo: () => {
          throw new Error('Graphify no disponible en test');
        },
      }),
    /Graphify no disponible/,
  );
  assert.ok(!fs.existsSync(outDir));
});

// Con tope: un fetch o un close colgado dejaba el test (y la integración del despachador) esperando para siempre (K-004).
const pedir = (url) => fetch(url, { signal: AbortSignal.timeout(15_000) });

test('el panel en dist/ responde en un servidor estático', { timeout: 60_000 }, async () => {
  const root = fixture();
  const outDir = path.join(root, 'dist');
  buildWeb({ root, outDir, quiet: true, generarGrafo: sembrarGrafo });

  const server = await servirEstático(outDir);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const html = await pedir(`${base}/`).then((r) => {
    assert.equal(r.status, 200);
    return r.text();
  });
  assert.match(html, /<orquestacion-panel/);

  const json = await pedir(`${base}/orchestration-state.json`).then((r) => {
    assert.equal(r.status, 200);
    return r.json();
  });
  assert.equal(json.version, 1);
  assert.equal(json.codigo?.html, 'grafo/graph.html');

  const grafo = await pedir(`${base}/grafo/graph.html`).then((r) => {
    assert.equal(r.status, 200);
    return r.text();
  });
  assert.match(grafo, /grafo-test/);

  const js = await pedir(`${base}/orquestacion.js`).then((r) => {
    assert.equal(r.status, 200);
    return r.text();
  });
  assert.match(js, /customElements\.define\(['"]orquestacion-panel/);

  server.closeAllConnections(); // sin esto, close() espera a las conexiones keep-alive
  await new Promise((r) => server.close(r));
});

test('auditarDist detecta carpetas y rutas prohibidas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'okit-audit-'));
  fs.mkdirSync(path.join(dir, 'private'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'private', 'x.txt'), 'x');
  assert.ok(auditarDist(dir).some((m) => m.includes('prohibida')));

  fs.rmSync(path.join(dir, 'private'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'leak.txt'), 'E:\\repo\\graphify-out\\graph.json');
  assert.ok(auditarDist(dir).some((m) => m.includes('graphify-out')));

  fs.mkdirSync(path.join(dir, 'grafo'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'grafo', 'graph.html'), '<html>ok</html>');
  assert.deepEqual(auditarDist(dir).filter((m) => !m.includes('graphify-out')), []);
});

test('resolverGraphify prueba graphify, python -m graphify y python3 -m graphify', () => {
  const bin = resolverGraphify(KIT_ROOT);
  if (!bin) return;
  const candidatos = [['graphify'], ['python', '-m', 'graphify'], ['python3', '-m', 'graphify']];
  assert.ok(candidatos.some((c) => c.every((v, i) => bin[i] === v)));
});

test('auditoría: una ruta relativa con /home/ (página de Next.js) no es una ruta absoluta; las absolutas siguen frenando', () => {
  const op = { rutasAbsolutas: true };
  for (const ok of ['"source_file": "web/app/(app)/home/page.tsx"', 'src/var/x.ts', 'a.b/tmp/c', 'lib/Users/list.ts', '[x]/home/y', '~/home/z']) {
    assert.deepEqual(auditarTextoPublicable(ok, 'g', op), [], ok);
  }
  for (const mal of ['"/home/ana/repo/x.ts"', ' /Users/ana/x', 'file:///home/ana/x', '(/tmp/a)', '=/var/lib/x']) {
    assert.match(auditarTextoPublicable(mal, 'g', op).join(), /ruta absoluta Unix/, mal);
  }
});

test('npm test corta un test colgado en vez de esperarlo para siempre (K-004)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(KIT_ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.test, /--test-timeout=[1-9]\d*/);
});
