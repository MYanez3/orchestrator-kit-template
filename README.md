# orchestrator-kit

Template para que **Claude Code, Cursor y Codex** trabajen juntos en un proyecto, con una orquestadora, un humano que aprueba y un presupuesto que se respeta.

**El repo es la orquestadora:** todo el estado vive en archivos de texto, sin servicios externos ni dependencias. Solo hace falta Node 20 o más nuevo.

[![orchestrator-kit: el instalador arranca con el avatar en ASCII](docs/media/orchestrator-kit.gif)](docs/media/orchestrator-kit.mp4)

**Cómo se usa, en 48 segundos:** [docs/media/orchestrator-kit.mp4](docs/media/orchestrator-kit.mp4) (video en inglés: instalar, crear el proyecto, ver el panel y repartir las tareas).

## Arranque

```bash
npm run instalar
```

Un asistente por terminal revisa Node y git, detecta Claude Code, Codex y Cursor, carga tus planes en `config/ai-budget.yaml`, prepara el archivo de datos personales y el hook de privacidad, y crea tu primer proyecto. No pide contraseñas ni claves. Sin preguntas: `node scripts/instalar.mjs --si --plan-claude-code Pro --proyecto ../mi-app`.

Después:

```bash
npm run panel
```

Abre el panel en http://localhost:4173. Para ver datos de ejemplo, agregá `?demo` a la URL.

Para un proyecto nuevo: en Claude Code, `/new-project`. También funciona a mano:

```bash
node scripts/scaffold.mjs ../mi-proyecto --nombre "Mi proyecto"
```

## Estructura

| Ruta | Para qué |
|---|---|
| `AGENTS.md` | Reglas comunes para las 3 IAs. Codex y Cursor lo leen solos; Claude Code lo importa desde `CLAUDE.md` |
| `specs/` | Qué se construye. Plantilla: `specs/_plantilla.md` |
| `tasks/` | Una tarea por archivo, con dueño, modelo, criterios y estado |
| `handoffs/` | Traspasos de trabajo entre herramientas |
| `config/ai-budget.yaml` | Planes, límites, fechas de reinicio y consumo |
| `config/model-routing.md` | Complejidad → herramienta + modelo, y qué está prohibido |
| `docs/` | Vault de Obsidian (abrí la carpeta `docs/` como vault). Empezá por `index.md` |
| `private/` | Datos personales. Git los ignora y las IAs no los leen |
| `seguro/` | Versiones tokenizadas de `private/` (`{{EMAIL}}`…), que las IAs sí leen. Ver `docs/marcadores.md` |
| `graphify-out/` | Grafo del código (Graphify, modo 0 tokens). Ver `docs/graphify.md` |
| `scripts/` | `build-state`, `new`, `move`, `consumo`, `scaffold`, `serve` |
| `modules/orquestacion/` | Panel de nodos que solo lee `orchestration-state.json` |
| `.claude/skills/new-project/` | La skill `/new-project` |
| `.claude/skills/` · `.agents/skills/` | Skills de diseño web de [taste-skill](https://github.com/Leonxlnx/taste-skill) (MIT) para Claude, Codex y Cursor. Ver `docs/skills-diseno.md` |

## Scripts

| Comando | Qué hace |
|---|---|
| `npm run state` | Genera `orchestration-state.json` (`state:check` falla si hay errores de formato) |
| `npm run panel` | Servidor local + regeneración automática del estado |
| `node scripts/new.mjs task …` / `handoff …` | Crea una tarea o un handoff con el siguiente ID |
| `node scripts/move.mjs T-001 en-curso --actor cursor` | Cambia el estado y lo anota en el historial |
| `node scripts/consumo.mjs codex sesion_5h +4` | Suma consumo estimado (`--fuente panel` para el valor real) |
| `npm run despachar` | Lanza tareas listas según presupuesto y ruteo; `npm run despachar:seco` muestra qué lanzaría |
| `npm run tokenizar -- private/cv.md` | Copia a `seguro/` con los datos personales reemplazados por marcadores |
| `npm run completar -- seguro/carta.md` | Rellena los marcadores con los datos reales y lo deja en `private/salida/` |
| `npm run verificar` | Busca datos personales fuera de `private/` (también corre en cada commit) |
| `npm run graph` / `graph:setup` | Actualiza el grafo de Graphify / lo instala en el repo |
| `node scripts/importar-codex.mjs --chat "<nombre>" --salida private/chat-codex` | Saca un chat de Codex a Markdown (`--listar` muestra los chats). Sin IA; el original no se toca |
| `npm run remotos` | Chequea git, GitHub CLI y su sesión. `node scripts/remotos.mjs crear|registrar|listar` maneja los repos de `config/proyecto.yaml` (crear: siempre privado y con `--confirmado`) |
| `npm test` | Tests del parser, del flujo completo y de los marcadores |

## Reglas que no se negocian

- **Presupuesto:** nunca se sugiere ampliar planes, comprar créditos ni contratar otra IA. Cerca del límite solo se baja de modelo, se reparte, se reordena o se pausa hasta el reinicio.
- **Confirmación humana** antes de cualquier acción irreversible o que toque cuentas.
- **Privacidad:** los datos personales quedan solo en `private/`. Las IAs trabajan con marcadores, y un hook pre-commit frena cualquier fuga.

Más detalle en `docs/flujo.md`.
