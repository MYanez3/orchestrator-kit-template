# Panel remoto (Cloudflare Pages)

El panel de [[modulo-orquestacion]] se publica como sitio estático. El estado lo genera `scripts/build-state.mjs` en el momento del build; en la PC del humano sigue actualizándose con `npm run panel` o el despachador.

## Build en Cloudflare Pages

| Campo | Valor |
|---|---|
| Comando de build | `pip install graphifyy && npm run build:web` |
| Carpeta de salida | `dist` |
| Versión de Node | `22` (variable `NODE_VERSION` o `.nvmrc` si hace falta) |

Python 3.13 viene en la imagen de build de Cloudflare; Graphify corre en modo solo código (`extract --code-only`, `cluster-only --no-label`, sin LLM ni API keys). Si el grafo no se puede generar, el build falla (no se publica una web sin solapa Código). Solo a mano: `node scripts/build-web.mjs --sin-grafo`.

No hace falta framework: Pages sirve los archivos de `dist/` tal cual. El build **no** copia `private/`, `seguro/` ni la carpeta `graphify-out/` del repo; el HTML interactivo queda en `dist/grafo/` (ver test en `scripts/test/build-web.test.mjs`).

## Qué hay en dist/

- `index.html` — apunta a `./orchestration-state.json`
- `orquestacion.js` — web component del panel
- `orchestration-state.json` — snapshot de tasks, handoffs y presupuesto al construir (`codigo.html` → `grafo/graph.html`)
- `grafo/graph.html` — grafo interactivo de [[graphify]] generado en el build

Cada push a `main` que pase el build de Pages actualiza la web. Si el despachador no hace push automático, la URL remota solo cambia cuando alguien sube commits a `main`.

## En vivo y con todos los proyectos

Ver la spec `specs/panel-multiproyecto.md`.

- `npm run panel` (en el kit) arranca también `scripts/publicar.mjs --watch`: cada 3 min arma el estado de todos los proyectos de `config/proyectos.yaml` y, **si cambió**, lo sube a Workers KV (`orq-estado`, clave `estado-global`). Tope: 450 escrituras por día (el plan gratis permite 1.000).
- La web lee `/api/estado` (`functions/api/estado.js`, binding `ESTADO`, detrás de la misma clave). Si no hay nada publicado, cae al `orchestration-state.json` del build.
- Selector de proyecto arriba (`#p=<id>` en la URL) y tarjeta de tokens por proyecto: total y "nuevos" (sin caché), por IA.
- Credenciales del publicador en `~/.orq/cloudflare.json` (fuera del repo; el token solo puede escribir en KV). Sin ese archivo, el publicador avisa y no hace nada.
- No usa IA: no gasta tokens. Solo publica mientras la PC está prendida.
- **Sin panel abierto (Windows):** `node scripts/segundo-plano.mjs instalar` registra en el Programador de tareas (al iniciar sesión, sin ventanas) el lector de consumo y el publicador. `estado` dice si corre; `quitar` lo saca. Log en `~/.orq/segundo-plano.log`. Con eso corriendo, `npm run panel` no los duplica.
- Los grafos de cada proyecto también se suben a KV (`grafo:<id>`) cuando cambian, y la web los sirve en `/api/grafo/<id>`.

## Probar en local

```bash
npm run build:web
npx --yes serve dist -p 4173
```

Abrí http://localhost:4173 (cualquier servidor estático sirve).

## Acceso

Usuario y contraseña (HTTP Basic sobre HTTPS) con `functions/_middleware.js`. Las credenciales son **variables secretas** del proyecto en Cloudflare Pages: `PANEL_USUARIO` y `PANEL_CLAVE` (Settings → Variables and Secrets → tipo Secret, entorno Production). Nunca van en el repo. Sin esas variables la web responde 403 a todos.

Cloudflare Access quedó descartado: su plan gratis exige cargar una tarjeta (2026-10-04). Ver [[cli-headless-y-cloudflare]].

URL: https://tu-panel.pages.dev
