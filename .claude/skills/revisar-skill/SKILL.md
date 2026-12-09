---
name: revisar-skill
description: "Revisa e instala skills de terceros en el kit: las lee completas en un commit fijo, decide automática o a pedido y para qué IAs, las instala en las tres, ajusta config/skills.yaml y verifica que lo instalado sea lo revisado. Solo cuando el humano escribe /revisar-skill."
disable-model-invocation: true
---

# /revisar-skill <owner/repo> [skill …]

Lo usa la orquestadora del kit. Las skills las instala solo este chat: el asesor de skills recomienda, no instala. Español rioplatense, una pregunta por vez.

## 1. Clonar en un commit fijo

- En la carpeta scratchpad: `git clone --depth 1 https://github.com/<owner>/<repo>.git`. Anotá `git rev-parse --short HEAD` y la fecha del commit (`git log -1 --format=%cs`).
- Mirá la licencia del repo.

## 2. Leer completo

- Cada `SKILL.md` y **todos** sus anexos, enteros, aunque el contexto esté casi lleno: se compacta y se sigue.
- Buscá:
  - **Red:** WebFetch, curl, descargas en cada uso. Claude despachado no tiene red: si hace falta un archivo, va como copia local (`archivos` en `config/skills.yaml`, como `command.md` de web-design-guidelines).
  - **Cuentas y pagos:** API keys o APIs pagas. Prohibidas (regla 1 de AGENTS.md): esa skill no se instala.
  - **Acciones:** git, instalar paquetes, subagentes, scripts que corre. En una tarea despachada fallan o están prohibidas.
  - **Rutas:** cosas como `${CLAUDE_PLUGIN_ROOT}` que no existen al instalar con `npx skills` → `reemplazos`.
  - **Otras skills** que nombra y no están instaladas.
  - **Rarezas:** "respuesta inicial" fija, errores en ejemplos (como `Max.max`) → `reemplazos` o `reemplazos_comunes`.
  - **Peso de la descripción:** las automáticas suman su descripción al contexto fijo de cada sesión.

## 3. Decidir y proponer

Para cada skill: si va, si es automática o **a pedido** (descripción larga, empuja una librería, lanza subagentes, pesa mucho), si es solo para Codex (imágenes) y en qué proyectos aplica (solo donde se usa). Si encaja en un tipo de tarea, sumala a `por_tipo`. Mostrale al humano la propuesta antes de instalar.

## 4. Instalar en el kit

```bash
npx -y skills add <owner>/<repo> -s <skill> [-s <otra>] -a claude-code -a codex -a cursor -y --copy
```

- **Verificá que lo instalado sea lo revisado:** `diff -r --strip-trailing-cr <clon>/skills/<s> .claude/skills/<s>` y lo mismo con `.agents/skills/<s>` (para las de Codex, solo esa).
- `config/skills.yaml`: `solo_a_pedido`, `solo_codex`, `archivos`, `reemplazos` o `reemplazos_comunes`, `por_tipo`, y el comentario del pack (repo, licencia, commit, fecha, qué se dejó afuera y por qué).
- `node scripts/skills-revisar.mjs --arreglar` y después sin `--arreglar`: tiene que decir "skills como las quiere el kit".
- La tabla de `docs/skills-diseno.md` (o la nota que corresponda).
- `npm test` y commit.

## 5. Pasarlas a los proyectos que las usan

`sincronizar.mjs` no agrega skills que el proyecto no tiene. Para sumarlas a un proyecto:

- Instalalas ahí con el mismo `npx skills add`, desde la carpeta del proyecto, o copiá las carpetas y las entradas de `skills-lock.json` desde el kit.
- `node scripts/sincronizar.mjs --a ../<Proyecto> --aplicar` para la política.
- `node scripts/skills-revisar.mjs --arreglar`, `npm test` y commit en el proyecto.

## 6. Cerrar

- Borrá el clon del scratchpad.
- Contale al humano qué se instaló, dónde, qué se dejó afuera y por qué, y preguntá si sube el kit.
