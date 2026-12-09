# Recorrer una URL (evidencia visual)

`node scripts/recorrer.mjs --url <url> [--salida <carpeta>] [--video] [--preparar <módulo.mjs>]` (o `npm run recorrer -- --url <url>`) abre una página pública con un navegador limpio y deja capturas y medidas para auditar o rediseñar. No usa IA ni red más allá de la URL.

## Qué genera

Por cada combinación de **ancho** (1440×900 y 390×844 móvil con táctil) y **esquema** (claro y oscuro):

- Captura de página completa y una por sección (`header`, `nav`, `main > section`, `section`, `footer` visibles; hasta 12).
- Secuencia bajando de a una pantalla (hasta 15), normal y con `reducedMotion: 'reduce'`.
- Hover y foco de teclado de los botones y enlaces principales (primero header/nav, después el hero; hasta 8), recortados al elemento con margen.
- `medidas.json`: animaciones y transiciones (nombre, elemento, duración, delay, easing, iteraciones, propiedades animadas), fuentes de `document.fonts` con su estado, colores computados (`color`, `background-color`, `border-color`) de html, body, h1 a h3, a, button y las secciones, mensajes de consola `error` y `warning` y errores de la página, LCP (ms) y CLS (suma de layout shifts sin input reciente).
- `indice.md`: cada archivo con una línea (ancho, esquema, qué es, URL).
- Con `--video`, un `.webm` por combinación.

Nombres estables: `1440-claro-completa.png`, `390-oscuro-seccion-02-section-precios.png`, `1440-claro-scroll-03.png`, `1440-claro-scroll-reducido-01.png`, `1440-claro-hover-01-inicio.png`, `1440-claro-foco-01-inicio.png`.

Sin `--salida`, todo va a `docs/auditoria/capturas/<host>-<AAAAMMDD-HHMM>/`. Esa carpeta **no está en `.gitignore`**: las capturas son evidencia del proyecto y se pueden commitear (pesan: unos 80 archivos por recorrido).

## Reglas

- Solo `http:` y `https:` (se rechaza `file:`, `data:`, etc.), y sin usuario ni contraseña en la URL.
- Nunca escribe dentro de `private/` ni `seguro/`, y no lee `private/`.
- Un `browser.newContext()` nuevo por combinación: sin cookies, sin `storageState`, sin el perfil del humano (nunca `launchPersistentContext`).
- Si la página (o una redirección) muestra un `input[type=password]` visible, avisa y corta sin seguir interactuando: es para páginas públicas.
- Video solo con `--video`.
- Termina con código distinto de 0 y un mensaje claro ante cualquier error.

## Páginas internas de una app local: --preparar

Para recorrer pantallas que piden sesión en una app **local** (por ejemplo, con una sesión simulada), `--preparar <módulo.mjs>` (ruta relativa al cwd) carga un módulo del proyecto que exporta:

```js
export async function preparar(browser, contextOptions, { colorScheme }) {
  // contextOptions ya trae viewport, colorScheme, reducedMotion, deviceScaleFactor, isMobile, hasTouch,
  // acceptDownloads: false y, con --video, recordVideo. Devuelve un BrowserContext.
  return browser.newContext({ ...contextOptions, extraHTTPHeaders: { 'x-sesion': 'prueba' } });
}
```

Se llama una vez por combinación (ancho × esquema) en vez de `browser.newContext(contextOptions)`; el script cierra el contexto que devuelve. Reglas:

- **Solo URLs locales**: hostname exactamente `localhost`, `127.0.0.1` o `[::1]`. Con cualquier otro (`0.0.0.0`, `*.localhost`, IPs de la LAN, sitios reales) frena con error antes de lanzar el navegador.
- Con `--preparar` se bloquea todo lo que no sea local (la sesión simulada no puede viajar a otro host): fuentes, scripts de CDN, analytics e imágenes externas no cargan, y es lo esperable. Una redirección a un host no local frena el recorrido con "con --preparar solo se recorren hosts locales; la página fue a …". `medidas.json` y `indice.md` anotan cuántas requests externas se bloquearon, solo por host.
- **El módulo puede simular hosts externos con `route.fulfill`** (por ejemplo una fixture que hace de `*.supabase.co`): `context.route('https://demo.supabase.co/rest/**', (route) => route.fulfill({ ... }))`. Esa respuesta llega a la página y no cuenta como bloqueada. Lo que ningún handler atiende (o pasa con `route.fallback()`) cae en el bloqueo del kit.
- **`continue` y `fetch` a afuera se bloquean.** `browser` es un envoltorio: su `newContext()` deja el bloqueo del kit registrado antes de devolverte el contexto, así que tus `route` corren primero y el del kit al final. Dentro de tus handlers, `route.continue()` y `route.fetch()` (también desde `page.route`) con un destino no local, o con una `{ url }` no local, abortan la request y la cuentan; `route.fetch()` además falla para que tu handler no siga. Un `route.fulfill` con un 3xx cuyo `Location` sale de lo local también se aborta. `continue()` a un destino local pasa por el bloqueo del kit, que revisa las redirecciones.
- Tus `unroute()` y `unrouteAll()` solo quitan lo que registraste vos (no el bloqueo del kit); `routeFromHAR` se rechaza con error; `browser.newPage()` no está (crearía una página sin bloqueo). Si un handler tuyo tira un error, la request se aborta y queda como aviso en `medidas.json`.
- `preparar()` tiene que devolver un contexto creado con ese `browser.newContext()`; si no, frena con error claro.
- La navegación principal tiene que terminar en un host local aunque la simules con `fulfill`: si la página va a otro host, frena.
- Límites: el bloqueo cubre lo que pasa por `route` del navegador. Lo que tu módulo haga desde Node (`fetch`, `context.request`, `page.request`) o por WebSocket no pasa por ahí: no mandes la sesión simulada a un host real.
- Frena también si el módulo no existe, está dentro de `private/` o `seguro/`, no se puede importar, no exporta una función `preparar` o si lo que devuelve no tiene `newPage`.
- El módulo usa **solo sesiones de prueba del proyecto** (un usuario de seed, una cookie o un header que solo entiende el servidor de desarrollo). Nunca credenciales reales, ni datos de `private/`, ni `storageState` o perfiles del humano.
- Si la página, ya con la sesión simulada, igual muestra un `input[type=password]` visible, corta como siempre.
- `indice.md` y `medidas.json` anotan que se usó `--preparar` (la ruta del módulo, no su contenido).

## Navegador

`scripts/lib/navegador.mjs` prueba, en orden: el Google Chrome instalado (`channel: 'chrome'`), el Chromium más nuevo que ya bajó Playwright (`ms-playwright/chromium-*`; en Windows `%LOCALAPPDATA%\ms-playwright`, o `PLAYWRIGHT_BROWSERS_PATH`) y, si no hay ninguno, falla con "no hay navegador: instalá Google Chrome o corré `npx playwright install chromium`". Nunca descarga nada solo. Si falta `playwright`, dice que corras `npm install` en la raíz.

## En un proyecto

`playwright` (versión exacta, `1.63.0`) es devDependency del `package.json` raíz, que llega por [[sincronizar]] y `scaffold`. El `package-lock.json` **no** se sincroniza: cada proyecto genera el suyo. Una vez por proyecto, en la raíz:

```
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install
```

(en PowerShell: `$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1; npm install`). Con eso no baja navegadores: se usa el Chrome instalado. El [[despachador]] enlaza ese `node_modules` en cada worktree (modo `enlace`), así que `recorrer` anda también dentro de una tarea despachada.

Lo cubre `scripts/test/recorrer.test.mjs` con una página propia en `127.0.0.1` (y un módulo de ejemplo de `--preparar` en la carpeta temporal); se saltea, diciendo por qué, si no hay Playwright o navegador. Ver [[index]].
