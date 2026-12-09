---
name: new-project
description: Arranca un proyecto nuevo sobre el orchestrator-kit. Copia la estructura, entrevista al humano (objetivo, stack, reparto entre IAs) una pregunta por vez, escribe la spec inicial y crea las tareas ya asignadas con herramienta y modelo. Usar cuando el humano pida empezar un proyecto, scaffoldear o "/new-project".
---

# /new-project

Hablá en español rioplatense. **Una sola pregunta por mensaje** y solo lo imprescindible. Si algo se puede deducir, deducilo y decí qué supusiste.

## 0. Dónde

- Si este repo ya es una copia del kit sin tareas (`tasks/` solo tiene `_plantilla.md`), se trabaja acá. Pasá al paso 1.
- Si no, preguntá la carpeta destino y corré:
  `node scripts/scaffold.mjs <destino> --nombre "<nombre>"`
  El script no pisa nada. Por defecto comparte `config/ai-budget.yaml` con el kit, porque los límites son por cuenta y no por repo. A partir de ahí trabajá en el destino.

Después del scaffold, en el destino:
- `node scripts/marcadores.mjs instalar-hook`: hook pre-commit contra fugas de datos personales.
- Si Graphify está instalado (`graphify --version`): `npm run graph:setup` (solo código, 0 tokens).

## 1. Entrevista (una pregunta por mensaje)

1. **Objetivo:** qué tiene que lograr el proyecto y para quién.
2. **Stack:** si el humano no tiene preferencia, proponé uno con una línea de justificación y pedí el OK.
3. **Reparto entre IAs:** proponé uno según `config/model-routing.md` y el consumo actual de `config/ai-budget.yaml` (por ejemplo: "Claude Code: spec y arquitectura · Cursor: features · Codex: tareas mecánicas y CI") y pedí que lo confirme o lo ajuste.

4. **Base de UI (solo si el proyecto es web):** proponé la base de `docs/base-ui.md` (shadcn/ui sobre Base UI, Tailwind v4, Motion, Phosphor, Geist; registros Magic UI, Motion Primitives y React Bits; opcional Paper Shaders con versión fija) y pedí que la acepte, la ajuste o la descarte. Dejá la elección en la sección "Base de UI" de la spec. Los componentes **se agregan solo en esta sesión interactiva y con OK del humano**: nunca en una tarea despachada (las tareas de UI parten de lo que ya quedó instalado). No uses versiones pagas ni skills o MCP de Magic UI y Animate UI, ni el MCP de shadcn (la skill oficial de shadcn la decide `/revisar-skill`). Si el humano tiene capturas de referencia, van a `docs/referencias/`.

Preguntá algo más solo si sin esa respuesta no podés escribir la spec (por ejemplo, si va a manejar datos personales). En ese caso, los datos del humano están en `~/.orq/datos.yaml` (uno solo para todos los proyectos; plantilla en `config/datos.plantilla.yaml`) y en la spec y las tareas se escriben siempre como marcadores (`{{EMAIL}}`). Ver `docs/marcadores.md`.

Si mientras armás el proyecto encontrás un bug de algo que vino del kit, reportalo con `node scripts/reportar-kit.mjs` y pasale al humano el prompt que imprime (ver "Bugs del kit" en AGENTS.md).

## 2. Spec

- Copiá `specs/_plantilla.md` a `specs/<slug>.md` y completala con lo que dijo el humano. No inventes requisitos: lo que no se sepa va a "Preguntas abiertas".
- Completá `config/proyecto.yaml` (`nombre`, `descripcion`, `spec`).

## 3. Tareas ("issues" asignados)

- Partí la spec en 5–12 tareas chicas, cada una con criterios de aceptación verificables.
- Clasificá cada una (mecánica, rutina o compleja) y asignale herramienta y modelo con la tabla de `config/model-routing.md`. Si la 1ª opción está en aviso o crítico en `ai-budget.yaml`, usá la 2ª o la 3ª. **Nunca sugieras ampliar planes ni comprar créditos.**
- Creá cada tarea con el script, que asigna el ID solo:
  `node scripts/new.mjs task --titulo "…" --dueño <herramienta> --complejidad <nivel> --modelo "<modelo>" [--esfuerzo medium] [--prioridad 1] [--depende T-001] [--aprobacion] [--tipo pantalla,bug] --spec specs/<slug>.md`
  `--tipo` pone las skills que la IA tiene que usar (tabla en `config/skills.yaml` → `por_tipo`: pantalla, rediseno, animacion, bug, logica, seguridad). Poné el tipo que corresponda; si ninguno aplica, no lo pongas.
- Usá `--aprobacion` en toda tarea que haga algo irreversible o toque cuentas (crear repos, deploy, publicar, enviar).
- Después editá cada archivo para escribir el Objetivo, los Criterios y el Contexto reales.
- Listá los IDs en la sección "Tareas iniciales" de la spec.

## 4. Cierre

1. `node scripts/build-state.mjs --strict` debe terminar sin errores.
2. Mostrale al humano una tabla: ID · título · dueño · modelo · depende de.
3. Preguntale si aprueba la spec. Si dice que sí, cambiá `estado: aprobada` en la spec.
4. **Repos remotos:**
   - `node scripts/remotos.mjs chequear`. Si falta `gh` o su sesión, pasale al humano lo que imprime: instalarlo (`winget install --id GitHub.cli -e` en Windows) y `gh auth login` los hace él.
   - Preguntá (una sola pregunta) si quiere repo remoto y si el proyecto ya tiene otros (por ejemplo, el repo de donde se importó el código o el de la tesis).
   - Los que ya existen: `node scripts/remotos.mjs registrar --url https://github.com/<dueño>/<repo> --rol origen|tesis|otro`.
   - El principal, solo con su OK explícito: `node scripts/remotos.mjs crear --nombre <repo> --confirmado` (siempre **privado**; agrega el remoto `origin` y lo registra en `config/proyecto.yaml`). El push es otra confirmación.
   - Issues u otras acciones en GitHub, también con confirmación explícita.
5. Contale cómo ver el panel: el scaffold ya lo sumó al panel multiproyecto (`config/proyectos.yaml` del kit), así que aparece en el selector del panel del kit (`npm run panel` en el kit → http://localhost:4173) y en la web del celular. Recordale que los títulos y notas de tareas se publican: nada de datos personales ahí.
