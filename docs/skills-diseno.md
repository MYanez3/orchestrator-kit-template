# Skills de diseño web

Seis skills de [taste-skill](https://github.com/Leonxlnx/taste-skill) (MIT). Las tres de diseño están en `.claude/skills/` (Claude Code) y en `.agents/skills/` (Codex y Cursor); las tres de imágenes, solo en `.agents/skills/`. Las versiones quedan fijadas en `skills-lock.json` y se actualizan con `npx skills update`.

| Skill | Para qué | Quién |
|---|---|---|
| `design-taste-frontend` | La "taste-skill" principal: landing pages, portfolios y rediseños con criterio de diseño. No es para dashboards | cualquiera |
| `redesign-existing-projects` | Auditar un sitio que ya existe y subirle el nivel sin romperlo | cualquiera |
| `full-output-enforcement` | Que el código salga completo, sin "// resto igual" ni placeholders. **Solo a pedido** (`/full-output-enforcement` o `$full-output-enforcement`): sola empujaba respuestas largas, contra las reglas 5 y 6 | cualquiera |
| `imagegen-frontend-web` | Generar imágenes de referencia de un sitio, una por sección. No escribe código | solo Codex |
| `imagegen-frontend-mobile` | Generar pantallas de app mobile dentro de un mockup de teléfono. No escribe código | solo Codex |
| `image-to-code` | Generar las imágenes del sitio, analizarlas y después programarlo igual | solo Codex |

## Imágenes

Solo Codex genera imágenes, con su herramienta `image_gen`, que entra en el plan Plus y consume de su límite. Las tareas que usan estas skills van con `dueño: codex` (ver [[ruteo]]).

El modo CLI de la skill `imagegen` de Codex pide `OPENAI_API_KEY` y factura por API: está prohibido (ver [[presupuesto]]).

## Cómo las usa cada IA

- **Claude Code** (`.claude/skills/`): las elige solo según la descripción, o con `/nombre`. Lanzado por el despachador solo puede usar las del `skills-lock.json` que estén en `.claude/skills/` (permiso `Skill(skill:<nombre>)`). Las de imágenes no están: Claude no genera imágenes y su descripción costaba contexto en cada sesión.
- **Codex** (`.agents/skills/`): las elige solo según la descripción, o con `$nombre`. También en `codex exec` (verificado en un log del despachador).
- **Cursor** (`.agents/skills/` y, por compatibilidad, `.claude/skills/`): las elige solo según la descripción. Como lee las dos carpetas, ve dos veces las tres de diseño. Las de imágenes también le llegan (por `.agents/skills/`): no hay una carpeta que lea solo Codex. Con la CLI (`agent -p`) la documentación no dice si las carga.

## Costo en contexto

Cada skill instalada suma su descripción a todas las sesiones (salvo las marcadas `disable-model-invocation: true`, que solo se usan a pedido). El texto completo (entre 3 y 88 KB) solo se carga cuando se usa. Antes de sumar otra skill de diseño, sacá una que no uses.

## Más skills de diseño

| Skill | Para qué | Quién | Origen |
|---|---|---|---|
| `web-design-guidelines` | Revisa UI terminada contra ~110 reglas (accesibilidad, foco, formularios, estados) y marca cada problema con `archivo:línea`. Útil al revisar handoffs de frontend | las tres | vercel-labs/agent-skills (MIT) |
| `ui-ux-pro-max` | Arma un sistema de diseño para apps y dashboards con datos locales (paletas, fuentes, guías UX). Python 3 sin dependencias, sin red | solo Codex (Cursor la ve igual) | nextlevelbuilder/ui-ux-pro-max-skill (MIT) |
| `minimalist-ui` | Estilo editorial sobrio (monocromo cálido, bento plano) para apps donde `design-taste-frontend` queda recargado. **Solo a pedido** | las tres | Leonxlnx/taste-skill (MIT) |

- `web-design-guidelines` bajaba sus reglas de internet en cada uso. El kit guarda `command.md` dentro de la skill (copia buena en `config/skills-archivos/`) y cambia sus pasos para leerlo de ahí: funciona sin red, también despachada.
- `ui-ux-pro-max`: sus comandos se corren desde la raíz del repo (`python .agents/skills/ui-ux-pro-max/scripts/search.py …`); el kit cambió la ruta `${CLAUDE_PLUGIN_ROOT}` que solo existe en plugins. Con `--persist` siempre va `--output-dir` a la raíz: queda en `design-system/` (ver mapa de AGENTS.md). Pesa ~3,7 MB, casi todo catálogos de fuentes e íconos.

## shadcn/ui

| Skill | Para qué | Quién | Origen | Contexto fijo |
|---|---|---|---|---|
| `shadcn` | Reglas para usar bien shadcn/ui: formularios con `FieldGroup`/`Field`, tokens semánticos en vez de colores crudos, `Card`/`Dialog` completos, chat con sus primitivas, íconos con `data-icon` | las tres, automática, solo en proyectos con `components.json` (otro proyecto) | shadcn-ui/ui (MIT), commit `e55b60b` | ~125 tokens |

- Despachada no corre la CLI: el kit le sacó `allowed-tools` (pre-aprobaba `npx shadcn` aun con `-p`, incluido `add`) y el ``!`npx shadcn@latest info --json` `` que corría al cargarse (sin red falla y aborta la skill). Lee `components.json` y `components/ui/`. Agregar o actualizar componentes, solo en sesión interactiva con OK (regla 10, [[base-ui]]).
- **Con `design-taste-frontend`:** la dirección visual (tipografía, paleta, ritmo, composición) la decide `design-taste-frontend`, y se aplica a través de los tokens del tema (variables CSS en el archivo global y los `cva` de `components/ui/`), no con `className` sobre cada componente. `className` queda para el layout. Si las dos chocan, en un proyecto con shadcn manda la regla de shadcn y el cambio visual va al tema.
- No se instala `migrate-radix-to-base` (mismo repo): los proyectos ya parten de Base UI.

## Animación

| Skill | Para qué | Quién | Origen | Contexto fijo |
|---|---|---|---|---|
| `animate` | Animación de componentes de apps y paneles (modales, popovers, toasts, listas): decide si conviene animar, usa curvas y duraciones de tablas fijas y prefiere lo más barato. Solo texto: anda despachada | las tres, automática | emilkowalski/skills (MIT) | ~120 tokens |
| `review-animations` | Revisa la animación terminada contra 10 estándares. Para revisar handoffs de frontend; complementa a `web-design-guidelines` | las tres, **a pedido** | emilkowalski/skills (MIT) | 0 |
| `improve-animations` | Audita toda la animación de un proyecto y escribe planes autocontenidos en `plans/` para que los ejecute otra IA o un modelo liviano. No toca el código. Lanza hasta 8 subagentes: en Claude, pedile `quick` | las tres, **a pedido** | emilkowalski/skills (MIT) | 0 |
| `find-animation-opportunities` | Busca dónde falta animación y descarta casi todo lo demás (máximo 5–7 propuestas, con los valores exactos). No toca el código | las tres, **a pedido** | emilkowalski/skills (MIT) | 0 |
| `pick-ui-library` | Elige la librería para una tarea de frontend de una lista curada (toasts, drag and drop, gráficos, estado…) | las tres, **a pedido** | emilkowalski/skills (MIT) | 0 |
| `gsap-react` | Usar bien GSAP en React (`useGSAP`, limpieza al desmontar) | las tres, **a pedido** | greensock/gsap-skills (MIT) | 0 |
| `gsap-scrolltrigger` | ScrollTrigger: pin, scrub, refresh | las tres, **a pedido** | greensock/gsap-skills (MIT) | 0 |

- En landings sigue mandando `design-taste-frontend`; `animate` es para componentes de apps y paneles.
- Las de GSAP van a pedido porque su descripción empuja GSAP por sobre Motion. `useGSAP` necesita el paquete `@gsap/react`, que no se puede instalar en una tarea despachada. GSAP usa la licencia Standard No Charge de Webflow: gratis, pero no open source.
- El kit no trae ninguna librería de animación: se decide en la spec de cada proyecto. La base de UI que se propone (Motion, registros de componentes) está en [[base-ui]].
- Las de Emil, invocadas sin pedido, solo saludan y esperan. El kit lo deja solo para un chat interactivo: despachadas van directo a la tarea. No se instala `animate-expo` (React Native/Expo).
- `pick-ui-library` puede proponer instalar una librería: en una tarea despachada, una dependencia nueva la deja en `esperando-humano`.

## Video

| Skill | Para qué | Quién | Origen | Contexto fijo |
|---|---|---|---|---|
| `hyperframes` | Videos de demo hechos en HTML (lanzamientos, explicativos, gráficos, verticales, subtítulos): el contrato del render, el ciclo de trabajo y qué pide cada tipo de video | las tres, **a pedido**, tipo `video`; kit y otro proyecto | heygen-com/hyperframes (Apache 2.0), commit `c14d92a` | 0 |
| `hyperframes-cli` | La CLI por tarea: revisar (`lint`, `check`), ver cuadros (`snapshot`), editar la línea de tiempo, renderizar | las tres, **a pedido**, tipo `video` | ídem | 0 |

- **Despachada:** solo `lint`, `check --json` y `snapshot`, más leer el proyecto (`info`, `compositions`, `timeline`) y editar la línea de tiempo. No se frena a pedir que elijas una historia ni deja la vista previa corriendo: la historia sale de la tarea o queda bloqueada para que elijas. El render lo hacés vos.
- **Prohibidos despachada:** `preview`, `render`, `init`, `add`, `skills`, `upgrade`, `auth`, `cloud`, `lambda`, `cloudrun`, `publish`, `usage` (lee las credenciales de Claude Code y Codex), `feedback` (`--file-issue` publica el caso en una URL pública), `capture`, `docs`, `browser`, `catalog`, `tts`, `transcribe`, `remove-background`, `media-treatment`, `open`, `catch-up`, `scripts/bake-basemap.mjs` y `locate.mjs auto`. El kit lo escribe arriba de las dos skills y les saca el render en la nube, el feedback, el uso del plan y la app de escritorio.
- **En sesión con vos y con OK:**
  - Crear el proyecto de video: `npx hyperframes init <dir> --skip-skills`, con `HYPERFRAMES_SKIP_SKILLS=1`, `HYPERFRAMES_NO_TELEMETRY=1` y `HYPERFRAMES_NO_UPDATE_CHECK=1`, y `hyperframes` fijado en su `package.json` (si no, `npx` lo baja). Nunca `auth login`.
  - La primera `npx hyperframes browser ensure`, que baja Chrome.
  - La vista previa y el render: uno por vez, `--quality draft` mientras se itera. Si se corta el DNS en medio de un render, anotalo: se sospecha de Norton.
- **Requisitos:** Node 22+ y FFmpeg; se revisan con `npx hyperframes doctor --json`. En Windows, si FFmpeg no está en el PATH: `HYPERFRAMES_FFMPEG_PATH` y `HYPERFRAMES_FFPROBE_PATH`.
- **Fuentes:** solo las que trae HyperFrames o un `@font-face` a `assets/fonts/`. Las de Google se bajan al compilar y, sin red, `check` las marca como error.
- **No se instalan:** `hyperframes-registry`, `media-use`, `figma`, `slideshow`, `reverse-any-video` y `remotion-to-hyperframes`, porque usan red, cuentas o modelos que se bajan. Los efectos se escriben a mano y los medios los pone el humano en `assets/`. Las referencias que las nombran siguen ahí: la nota del kit avisa que no están.
- Cada copia pesa ~1,4 MB, casi todo referencias y fuentes con licencia OFL. Remotion se descartó ([T-039](../tasks/T-039-revisar-e-instalar-la-skill-remotion.md)).

## Ilustración de producto

| Skill | Para qué | Quién | Origen | Contexto fijo |
|---|---|---|---|---|
| `stageshow` | UI de producto falsa pero creíble en React: heros, tarjetas, bento grids y demos cortas con cursor que viven en la página (landing, README, docs). Trae un kit de piezas (`Stage`, `Window`, `Phone`, `Act`…), 71 ejemplos y scripts que filman la escena para revisarla | Claude Code y Codex (Cursor la ve por `.agents/skills/`), **a pedido**, tipo `ilustracion` | benjitaylor/skills (MIT), commit `299140f` | 0 |

- **Con HyperFrames:** un video para redes es `hyperframes` (tipo `video`); una animación dentro de la página, `stageshow`. Una tarea `ilustracion` no lleva también `design-taste-frontend` ni `minimalist-ui`: Stageshow manda copiar sus ejemplos y sus reglas chocan.
- **Despachada filma:**
  - Solo contra el dev server del proyecto. Si lo levanta, lo apaga antes de terminar.
  - Primero el ejemplo de referencia: lo copia al proyecto y lo filma con `--still` antes de cambiarlo. Después filma su pieza con `--gate`.
  - Las capturas van a `logs/stageshow/`, que git ignora.
  - Usa `node .claude/skills/stageshow/scripts/film.mjs` (en Codex, `.agents/skills/…`).
  - Necesita `playwright-core`, que en el kit y en otro proyecto lo resuelve el `playwright` de la raíz, y Google Chrome instalado (o `CHROME_PATH`). Si falta algo, la tarea queda bloqueada y no instala nada.
- **Despachada no:** `npm install` ni `npm run dev` en la carpeta de la skill (su playground), subagentes (la revisión de "ojo fresco" es una autorrevisión con `references/review.md`, anotada en `REHEARSAL.md`), copiar `kit/` ni sumar dependencias. Si diez filmaciones no cambian nada, se bloquea para el humano.
- **Por proyecto, en sesión con OK (regla 10):** copiar `kit/` de la skill al proyecto; si falta, sumar `lucide-react`. otro proyecto ya tiene `lucide-react` 1.31 (están los 31 íconos que usa el kit), React 19 y Playwright 1.63: solo le falta `kit/`.
- **Licencias:**
  - Todo es MIT salvo los íconos de apps de `assets/app-icons.ts` y los logos de `kit/brands/`. Esos, y los estudios de productos reales (Figma, Linear, Slack, Gmail… y el cuadro de bienvenida de Claude Code en `hero-demo`), no van en nada publicado.
  - `kit/index.ts` reexporta los logos, así que copiar `kit/` los arrastra: van con sus `LICENSE-*.txt` y `SOURCES.md`.
- Pesa ~3,2 MB por copia (372 archivos) y se instala entera, porque `teaching/` y `playground/` los citan sus pasos. Al usarla carga entre 10.000 y 20.000 tokens: es para una pieza puntual, no para cada pantalla.

## Arte ASCII

| Skill | Para qué | Quién | Origen | Contexto fijo |
|---|---|---|---|---|
| `ascii-shader-tsx` | Un componente React/TSX autocontenido (un archivo, Canvas 2D, nada más que React) con arte ASCII a color: fondos animados, imagen/video/webcam a ASCII, dithering, braille, halftone, CRT o glitch, interacción con el mouse | Las 3 IAs, **a pedido**, tipo `ascii` | Codeptor/ascii-shader-tsx (MIT según su README; el repo no trae LICENSE), commit `c2bec99` | 0 |

- Una tarea `ascii` no lleva también `design-taste-frontend`: el componente es decorativo y la skill ya fija su estructura.
- Lo que pide al componente: `aria-hidden="true"` en el canvas, un solo cuadro quieto con `prefers-reduced-motion` y limpiar el `requestAnimationFrame` y el `ResizeObserver` al desmontar. En Next.js, `'use client'` arriba.
- El modo webcam usa `getUserMedia`: el navegador le pide permiso a quien visita. Sin scripts ni red; son SKILL.md y 9 referencias (~174 KB) que lee según el efecto.

## Skills de método (addyosmani/agent-skills, MIT)

Para las tres IAs (ver `config/skills.yaml`). `debugging-and-error-recovery` y `test-driven-development` se revisaron en el commit `1401c8b` y su anexo (`testing-patterns.md`) está en `.claude/references/` y `.agents/references/`. `security-and-hardening` se revisó en `e997ac5` y trae sus anexos dentro de su carpeta (`references/hardening-patterns.md` y `references/shared/security-checklist.md`).

| Skill | Para qué | Dónde |
|---|---|---|
| `debugging-and-error-recovery` | Método fijo ante un fallo: reproducir, aislar, arreglar la causa y dejar un test de guarda | kit y proyectos |
| `test-driven-development` | Escribir el test antes del código y, en un bug, el test que lo reproduce | kit y proyectos |
| `security-and-hardening` | Seguridad: entradas, auth, secretos, dependencias, datos personales, features con LLM. A pedido; entra por `--tipo seguridad` | kit y otro proyecto |

- Sugieren `git bisect` y `npm install`: en una tarea despachada están prohibidos y van a fallar. Es esperable, no un bug.
- `test-driven-development` se activa ante casi cualquier cambio y pesa ~16 KB: si aprieta el plan de Claude, acotar su descripción. Su sección de subagentes no aplica a Claude despachado.
- `security-and-hardening` va a pedido porque su descripción (~150 tokens) se activaría en casi cualquier tarea web. Despachada no corre `npm audit`, `npm ci` ni git (los deja en la nota de cierre para el humano) y lo que pide aprobar ("Ask First") pasa la tarea a `esperando-humano`.
- `code-review-and-quality`, del mismo pack, no se instala: duplica a `ponytail-review`, pesa ~21 KB y sus pasos con git, preguntas y test de mutación no andan despachados.

## Revisión de código

| Skill | Para qué | Dónde |
|---|---|---|
| `ponytail-review` (DietrichGebert/ponytail, MIT, `ebd8654`) | Revisar un cambio en un solo reporte: bugs, seguridad, carga (loops, consultas por ítem), tests faltantes, velocidad y código de más. Cada hallazgo con un caso concreto, veredicto al final y sin tocar código | kit |

- **Interactivo en Claude:** seguí con `/code-review`, `/security-review` y `/simplify`; `/ponytail-review` como segunda opinión con veredicto. En Codex y Cursor, `$ponytail-review` o pedírsela por nombre.
- **Despachada:** esos tres comandos de Claude no andan (no están en el lock, piden git y lanzan subagentes). Se crea una tarea de revisión con `--tipo revision`, asignada a una IA distinta de la que escribió el código, que nombre los archivos o la tarea a revisar: sin git no hay diff, y si no nombra nada se bloquea. El reporte queda en el log del despachador y el veredicto en la nota de cierre.
- A pedido: su descripción compite con `/code-review`. Solo se instaló esta skill del repo: ni el plugin, ni sus hooks, ni `ponytail` ni las otras `ponytail-*`.

## Ojo al actualizar

El kit ajusta skills de terceros: las de imágenes no van en `.claude/skills/` y `full-output-enforcement` es solo a pedido (`config/skills.yaml`), y Graphify queda solo con `/graphify` y con el aviso de la regla 8. `skills-lock.json` no guarda a qué IA va cada skill y `npx skills update` no deja elegirlo, así que una actualización puede deshacerlo.

- **`skills-lock.json` va en el formato 2** de `npx skills` (1.9.0 en adelante), que guarda el commit y un hash del original. Las skills que el kit ajusta (reemplazos, a pedido, archivos) quedan con `computedHash` vacío porque no coinciden con el original: `npx skills update` las vuelve a bajar siempre y `skills list` las marca "modified". Es esperable; `skills-revisar --arreglar` les reaplica los ajustes. El kit solo lee del lock los nombres.
- **Actualizar:** `npm run skills:actualizar` (actualiza y después reaplica los ajustes, sin tocar las copias de Codex en `.agents/skills/`).
- **Revisar:** `npm run skills:revisar` avisa si algo quedó distinto. Un test lo revisa en cada `npm test`.
- Graphify también lo reajusta `node scripts/graphify-setup.mjs` después de `graphify install` (ver [[graphify]]).
