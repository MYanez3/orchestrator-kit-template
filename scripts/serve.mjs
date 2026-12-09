#!/usr/bin/env node
// Servidor estático mínimo para ver el módulo Orquestación en http://localhost:4173
// (el navegador no deja leer orchestration-state.json desde file://).
//
//   node scripts/serve.mjs            sirve el repo
//   node scripts/serve.mjs --watch    además regenera el estado cuando cambian tasks/handoffs/config
//   PORT=5000 node scripts/serve.mjs
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { estadoGlobal, leerRegistro } from './estado-global.mjs';
import { conEstiloMobile } from './build-web.mjs';
import { KIT_ROOT, parseArgs } from './lib/kit.mjs';
import { segundoPlanoActivo } from './segundo-plano.mjs';

const args = parseArgs(process.argv.slice(2));
const port = Number(process.env.PORT ?? args.port ?? 4173);
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
// Nunca servir datos personales ni internos del repo.
const PROHIBIDO = /^\/(private|\.git|node_modules)(\/|$)/;

export function crearServidor({ root = KIT_ROOT, construir = estadoGlobal } = {}) {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith('/api/grafo/')) {
      const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' };
      if (req.method !== 'GET') {
        res.writeHead(405, { ...headers, Allow: 'GET' });
        return res.end('Método no permitido');
      }
      const id = pathname.slice('/api/grafo/'.length);
      try {
        const proyecto = /^[a-z0-9-]+$/.test(id) && leerRegistro(root).find((p) => p.id === id);
        if (proyecto) {
          const html = fs.readFileSync(path.resolve(root, proyecto.ruta, 'graphify-out', 'graph.html'), 'utf8');
          res.writeHead(200, headers);
          return res.end(conEstiloMobile(html));
        }
      } catch { /* Sin exponer rutas locales ni errores internos. */ }
      res.writeHead(404, headers);
      return res.end('Grafo no encontrado');
    }
    if (pathname === '/api/estado') {
      const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' };
      if (req.method !== 'GET') {
        res.writeHead(405, { ...headers, Allow: 'GET' });
        return res.end(JSON.stringify({ error: 'Método no permitido' }));
      }
      try {
        const body = JSON.stringify(construir(root));
        res.writeHead(200, headers);
        return res.end(body);
      } catch {
        res.writeHead(500, headers);
        return res.end(JSON.stringify({ error: 'No se pudo armar el estado global' }));
      }
    }
    if (pathname === '/') {
      res.writeHead(302, { Location: '/modules/orquestacion/' });
      return res.end();
    }
    if (PROHIBIDO.test(pathname)) {
      res.writeHead(403);
      return res.end('prohibido');
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = path.resolve(root, `.${pathname}`);
    if (!file.startsWith(root + path.sep)) {
      res.writeHead(403);
      return res.end('prohibido');
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('no encontrado');
      }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = crearServidor();
  server.listen(port, '127.0.0.1', () => {
    console.log(`✓ Orquestación en http://localhost:${port}/modules/orquestacion/`);
  });
  
  if (args.watch) {
    const hijos = [spawn(process.execPath, [path.join(KIT_ROOT, 'scripts', 'build-state.mjs'), '--watch'], { stdio: 'inherit' })];
    // Si el lector y el publicador ya corren en segundo plano (segundo-plano.mjs), no se duplican.
    const pid = segundoPlanoActivo();
    if (pid) console.log(`· lector de consumo y publicador: ya corren en segundo plano (PID ${pid})`);
    else {
      hijos.push(
        spawn(process.execPath, [path.join(KIT_ROOT, 'scripts', 'medir-consumo.mjs'), '--watch'], { stdio: 'inherit' }),
        spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'publicar.mjs'), '--watch'], { stdio: 'inherit' }),
      );
    }
    const stop = () => {
      for (const c of hijos) c.kill();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }
}
