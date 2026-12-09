# Graphify

Grafo del código en `graphify-out/`, que las IAs consultan en lugar de leer archivos enteros. Se usa **solo en modo código**: tree-sitter local, 0 tokens y ninguna API key.

- **Consultar:** `graphify query "<pregunta>"` · `graphify path "A" "B"` · `graphify explain "X"`
- **Consultas cortas (14/10/2026):** `--budget 800` baja una consulta de unos 8.300 tokens a unos 730 sin perder lo buscado; el tope por defecto (2000) no se respeta. Para un símbolo conocido, `explain` cuesta unos 130.
- **Fuera del grafo:** skills y reglas de las IAs (`.agents/`, `.claude/`, `.codex/`, `.cursor/`) y el estado (`tasks/`, `handoffs/`, `reportes-kit/`). Eran la mayoría de los nodos: el grafo del kit bajó de 2467 a 740 y el de otro proyecto de 4295 a 2838.
- **Actualizar:** `graphify update .`. Además, los hooks de git lo hacen solos en cada commit y cada checkout.
- **Reinstalar en el repo:** `npm run graph:setup` (grafo, skills de Claude Code, Codex y Cursor, y hooks).
- **Verificar:** `npm run graph:check`.
- **Medido en este kit (03/10/2026):** 5,6x menos tokens por consulta. El 71x de su README es con repos grandes.

Cómo está conectado:

| Herramienta | Mecanismo |
|---|---|
| Claude Code | Sección en `CLAUDE.md` + hooks en `.claude/settings.json` que sugieren el grafo antes de buscar. La skill `/graphify` (~44 KB) **solo se carga si la invocás vos** (`disable-model-invocation`) |
| Codex | Sección en `AGENTS.md` + skill en `.codex/skills/graphify/` |
| Cursor | Regla `.cursor/rules/graphify.mdc` (siempre activa) |

Instalación (una vez por máquina): `uv tool install --system-certs graphifyy`. En esta PC quedó en `~/.local/share/uv/tools`, fuera de AppData: dentro de la app de Claude, AppData se redirige y Cursor y Codex no verían el programa.

Lo que gasta tokens (pide OK del humano): `/graphify` sobre docs, `--mode deep`, `extract` sin `--code-only`, `label` y `add`. Ver AGENTS.md, regla 8.

Ver [[graphify-vs-obsidian]] y [[presupuesto]].
