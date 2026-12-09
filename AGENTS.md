# AGENTS.md

Reglas para todas las IAs que trabajan en este repo: Claude Code, Cursor y Codex.
Idioma: español rioplatense.

**El repo es la orquestadora.** Todo el estado vive en archivos. Si algo no quedó escrito en un archivo, no pasó.

## Roles

- **Orquestadora** (Claude Code cuando el humano le pide orquestar): parte las specs en tareas, asigna `dueño` y `modelo` según [config/model-routing.md](config/model-routing.md) y las skills según el tipo de tarea (`--tipo`, tabla en `config/skills.yaml` → `por_tipo`), revisa handoffs y cuida el presupuesto. También trabaja por tareas: cualquier cambio en el kit (un arreglo, un script, una regla) arranca con su T-NNN y la cierra al terminar.
- **Ejecutoras** (Claude Code, Cursor, Codex): solo toman tareas donde el `dueño` sean ellas.
- **Humano**: aprueba todo lo irreversible y todo lo que toca sus cuentas, y corrige el consumo con los paneles reales.

## Mapa

| Ruta | Qué hay |
|---|---|
| `specs/` | Qué se construye y por qué (una spec por proyecto o épica) |
| `tasks/` | Una tarea por archivo: `T-NNN-slug.md`. Formato en `tasks/_plantilla.md` |
| `handoffs/` | Traspasos entre herramientas: `H-NNN-….md`. Formato en `handoffs/_plantilla.md` |
| `config/` | `ai-budget.yaml` (planes, límites y consumo), `model-routing.md`, `proyecto.yaml` |
| `docs/` | Vault de Obsidian: notas cortas enlazadas con `[[wikilinks]]`. Empezá por `docs/index.md` |
| `docs/producto.md` | Mapa de lo que el producto ya hace, organizado por módulo |
| `private/` | Datos personales. Ignorado por git. **Las IAs no lo leen** |
| `seguro/` | Versiones tokenizadas de `private/` (`{{EMAIL}}`, `{{NOMBRE}}`…). Las IAs leen de acá |
| `graphify-out/` | Grafo del código (Graphify, local). Consultalo antes de leer archivos sueltos |
| `orchestration-state.json` | Generado por `scripts/build-state.mjs`. No se edita a mano |
| `modules/orquestacion/` | Panel que solo lee el JSON |
| `design-system/` | Sistema de diseño que guarda la skill `ui-ux-pro-max` (Codex) con `--persist --output-dir <raíz del repo>`. Solo si se usó |

## Ciclo de una tarea

1. **Ver tu cola:** `node scripts/build-state.mjs`, después leé `orchestration-state.json` → `nodos` → el tuyo (`siguiente`).
2. **Tomarla:** la `pendiente` de mayor prioridad con tu nombre y todas sus `depende_de` en `hecha`.
   `node scripts/move.mjs T-NNN en-curso --actor <vos>`
   Si hay un handoff abierto para vos, leelo primero y marcalo: `node scripts/move.mjs H-NNN aceptado --actor <vos>`.
3. **Trabajar** con el `modelo` asignado. Marcá `- [x]` cada criterio de aceptación a medida que lo cumplís.
   Si la tarea tiene `skills:`, antes de empezar leé completo el `SKILL.md` de cada una y seguilo (en Claude, también con la herramienta Skill). Con el despachador es obligatorio: revisa en tu registro que las hayas abierto y, si no, no integra.
4. **Cerrar:**
   - Si la tarea agrega algo visible del producto, sumá una línea a `docs/producto.md` en su módulo, con enlace a la nota o tarea que lo respalda.
   - `node scripts/move.mjs T-NNN hecha --actor <vos> --nota "qué quedó"`. Si `requiere_aprobacion: true`, el script la deja en `esperando-humano`.
   - Si otra herramienta sigue: `node scripts/new.mjs handoff --tarea T-NNN --de <vos> --para <otra>` y completá todas sus secciones.
   - Consumo: `node scripts/consumo.mjs <vos> <ventana> +N --actor <vos>` (estimación según config/model-routing.md §5).
5. **Si te trabás:** `node scripts/move.mjs T-NNN bloqueada --actor <vos> --motivo "…"`. No improvises por fuera de la tarea.

Valores de `--actor`: `claude-code`, `cursor`, `codex`, `humano`, `orquestadora`.

## Si te lanzó el despachador

Trabajás en un worktree (rama `orq/T-NNN`), no en el repo principal. La variable `ORQ_ROOT` hace que los scripts escriban el estado en el repo principal:

- `node scripts/tildar.mjs T-NNN <n>`: marca el criterio n como cumplido. No edites `tasks/`, `handoffs/` ni `config/` a mano.
- `node scripts/move.mjs` y `node scripts/consumo.mjs`: igual que en el ciclo normal.
- Sin git: el despachador hace los commits de avance y la integración (tests + verificar + merge local).
- Un worktree nunca se borra con `git worktree remove`: entra al `node_modules` enlazado y vacía el real. Se borra con `node scripts/limpiar.mjs` (el despachador los deja trabados para que git lo frene).

Uso: `npm run despachar:seco` muestra qué lanzaría · `npm run despachar` lo lanza · interruptor y topes en `config/despacho.yaml`.

## Bugs del kit

Este repo se armó con el orchestrator-kit. Si encontrás un bug en algo que vino del kit (los scripts del kit, `modules/`, `functions/`, el despachador, los marcadores, las skills instaladas, este AGENTS.md):

1. Si te bloquea, podés hacer el arreglo mínimo acá, pero no lo des por cerrado.
2. Reportalo siempre: `node scripts/reportar-kit.mjs --titulo "…" --detalle "…" --archivos <rutas> --actor <vos> [--arreglo-local "…"]`. Queda en `reportes-kit/` y el script imprime un prompt.
3. Contale al humano el bug en dos líneas y pasale ese prompt tal cual, para que se lo dé a la orquestadora del kit.

En el repo del kit no hace falta: el bug se arregla ahí mismo. La orquestadora del kit los resuelve con `/resolver-reporte K-NNN` (el prompt ya empieza así) y sube skills de terceros con `/revisar-skill`.

## Reglas duras

1. **Presupuesto.** JAMÁS sugerir mejorar el plan, subir de nivel, comprar créditos o uso extra (usage credits, ChatGPT credits, on-demand de Cursor, API paga) ni contratar otra IA. Tampoco usar los modelos prohibidos de model-routing.md §4.
   Cuando una herramienta llega a `aviso_pct` en config/ai-budget.yaml, solo podés:
   a. bajar a un modelo más liviano (model-routing.md §3),
   b. repartir la tarea a otra de las 3 herramientas,
   c. reordenar la cola,
   d. pausar hasta el reinicio y avisarle al humano cuándo es (`proximo_reinicio`).
   Desde `critico_pct` no se le asignan tareas nuevas a esa herramienta.
2. **Confirmación humana** antes de cualquier acción irreversible o que toque cuentas: push, crear o borrar repos, publicar, borrar datos, enviar formularios, pagos, login, cambios de configuración de servicios. La tarea pasa a `esperando-humano` con `--motivo`.
3. **Privacidad con marcadores.** Los datos personales del humano están en `~/.orq/datos.yaml` (o en `private/datos.yaml` de un proyecto), y sus archivos personales en `private/`. Las IAs no leen ninguno de los dos (tampoco con `cat` ni scripts propios).
   - Dos niveles: los `sensibles` (DNI, teléfono, mail, dirección) nunca se ven ni se escriben; los `publicos` (nombre, LinkedIn) se pueden ver, pero no se agregan a nada que se vaya a publicar sin que el humano lo pida.
   - Para trabajar con un archivo personal: `node scripts/marcadores.mjs tokenizar private/<archivo>` y leé `seguro/<archivo>`.
   - Escribí siempre con marcadores (`{{EMAIL}}`), nunca el dato.
   - El texto final con datos reales se arma con `node scripts/marcadores.mjs completar seguro/<archivo>`, que lo deja en `private/salida/` para que lo revise el humano.
   - El hook pre-commit corre `verificar` y frena cualquier commit con un dato sensible (los públicos solo avisan).
   - Credenciales: nunca en el repo, ni siquiera en `private/`.
4. **No inventar.** Ni nombres de modelos, ni límites, ni datos del humano. Si falta algo, preguntá.
5. **Preguntar poco.** Solo lo imprescindible, una cosa por vez.
6. **Notas cortas.** En `docs/`, una idea por nota, enlazada con `[[wikilinks]]`. Contexto mínimo: cada archivo que leés cuesta tokens.
   Antes de proponer algo nuevo, mirá `docs/producto.md` para no proponer funcionalidades que ya existen.
7. **Proyecto nuevo:** seguí `.claude/skills/new-project/SKILL.md` (en Claude Code es `/new-project`).
8. **Graphify solo en modo código.** Usá `graphify query/path/explain`, y después de tocar código `graphify update .` (AST local: 0 tokens).
   - Prohibido sin OK del humano: `/graphify` sobre docs, `--mode deep`, `graphify extract` sin `--code-only`, `label` y `add`, porque gastan tokens del plan o de una API.
   - Nunca indexar `private/` ni `seguro/`: ya están en `.graphifyignore`.
   - Consultas cortas: `graphify query "…" --budget 800` (sin tope explícito puede devolver más de 8.000 tokens). Si ya sabés el nombre, `graphify explain "<símbolo>"` (unos 150). Ampliá solo si no alcanzó.
9. **Despacho manual, hasta que exista el despachador:**
   - Un proyecto de Codex por repo; este es **"Orquestation AUTO"**.
   - Un chat por tarea, llamado `T-NNN · título`.
   - En el chat se elige el modelo y el esfuerzo de la tarea. El primer mensaje apunta a `tasks/T-NNN-….md` y al ciclo de este archivo.
   - Con el despachador, la salida de cada tarea va a `logs/T-NNN-<herramienta>.log`.
10. **Componentes de UI de terceros** (shadcn, Magic UI, Motion Primitives, React Bits, Paper Shaders): agregarlos o actualizarlos nunca va en una tarea despachada (nada de `npx shadcn add/init/apply` ni instalar paquetes). Se agregan al armar el proyecto, en sesión interactiva y con OK del humano; las tareas usan y editan lo que ya está instalado. Sin versiones pagas ni skills o MCP de Magic UI y Animate UI. Ver [docs/base-ui.md](docs/base-ui.md).

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
