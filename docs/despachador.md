# Despachador

El despachador toma tareas pendientes, sin dependencias abiertas, y las ejecuta con la herramienta y el modelo definidos por el ruteo y el presupuesto. Cada tarea trabaja en su propio worktree y rama `orq/T-NNN`; el estado se actualiza en el repo principal.

- `npm run despachar:seco` muestra qué tareas lanzaría, sin ejecutarlas.
- `npm run despachar` procesa la cola lista, hasta vaciarla o alcanzar el tope por corrida.
- `npm run limpiar` elimina worktrees de tareas cerradas, ramas integradas y logs vencidos; `node scripts/limpiar.mjs --seco` solo muestra qué limpiaría. Los worktrees abiertos se conservan.

En `config/despacho.yaml`, `activo` es el interruptor y `max_tareas`, `max_minutos_por_tarea` y `checkpoint_min` fijan topes. También define `integrar` (`auto` o `manual`), la ubicación de worktrees, el comando de tests y cuántos días guardar logs. Con integración automática se corren tests y verificación de marcadores antes del merge local; los fallos o conflictos requieren resolver la integración. No se hace push.

`config/ruteo.yaml` asigna herramientas y modelos por complejidad, define alternativas ante límites de presupuesto y prohíbe ciertos modelos. Si una IA se queda sin cuota, el despachador registra agotada su ventana más corta, devuelve la tarea a la cola y conserva su avance para reasignarla según el ruteo.

Los registros quedan en `logs/T-NNN-herramienta.log` y `logs/despachador.log`. Las ramas son `orq/T-NNN`; los worktrees se guardan bajo la ruta configurada (por defecto `../.orq-worktrees/<repo>/T-NNN`).

Al relanzar una tarea con su worktree abierto, el worktree conserva la copia vieja de `tasks/` (K-009). Por eso el mensaje a la IA apunta al archivo de la tarea **en el repo principal** (ruta absoluta) y le dice que ignore la copia local; no se reescribe en el worktree para no chocar con el estado que los scripts escriben en main al integrar.

Limitaciones comprobadas: Cursor con `--force` bloquea `Shell(git)`, pero no bloquea lecturas; además, los worktrees no contienen `private/`.

## Al integrar

- **Codificación:** saca el BOM y repara las tildes rotas (UTF-8 leído como Windows-1252, típico de PowerShell 5.1) cuando la reparación es exacta; si no puede, la tarea queda bloqueada con la lista de archivos.
- **Dependencias nuevas:** si la rama agrega o cambia paquetes en cualquier manifiesto, no se integra sola: queda en `esperando-humano` con la lista. Cuentan `package.json` de cualquier carpeta, `pyproject.toml`, `Pipfile`, `requirements*.txt` y cualquier lockfile cambiado (las IAs no instalan, así que un lock tocado siempre se mira) (K-001). Revisalas y corré `node scripts/despachar.mjs --integrar T-NNN`.
- Después del merge: si cambiaron el `package.json` o el lock de la raíz, se instala en main (`npm ci`) y se repiten los tests. Las dependencias de subcarpetas y de Python no las instala el despachador: el mensaje de espera dice en qué carpetas las tenés que instalar vos; los tests corren igual en main.
- Las IAs tildan solo los criterios que comprobaron; lo que no pudieron correr (build de otra carpeta, otra versión de Python) va en la nota de cierre. Los tests que corre el despachador son los de `comando_tests`: si el proyecto tiene más de una pila, sumalas ahí.
- `--una T-NNN` termina cuando esa tarea termina, aunque haya otras listas.
- **Skills:** las que una tarea agrega o cambia en `.claude/skills/` se copian solas a `.agents/skills/` (donde las lee Codex).

## Dependencias en el worktree (K-003)

- El despachador enlaza cada `node_modules` del repo principal (raíz y subcarpetas como `web/`, hasta 3 niveles) en el mismo lugar del worktree, así la IA no se arma sus propios enlaces.
- **Antes de borrar un worktree saca todos los enlaces que haya adentro**, sean del despachador o de la IA: Git para Windows trata las junctions como carpetas y, si no, al borrar vaciaba el `node_modules` real.
- Un enlace que apunta afuera del worktree nunca se commitea.
- El despachador traba cada worktree (`git worktree lock`): un `git worktree remove` a mano falla y avisa que se borra con `node scripts/limpiar.mjs`, que primero saca los enlaces.
- Si el `node_modules` del repo principal lo armó pnpm (tiene `.modules.yaml` y hay `pnpm-lock.yaml`), el worktree recibe uno **real**: `pnpm install --offline --frozen-lockfile`, con hardlinks desde el store (sin red, sin copiar y sin tocar el real; unos 7 s en otro proyecto). Turbopack rechaza un `node_modules` que apunta fuera del proyecto (K-005 a K-007). Si esa instalación falla, queda el enlace; la salida va a `logs/T-NNN-dependencias.log`.
- Límite: con npm (sin pnpm) sigue siendo un enlace, así que Turbopack puede fallar en el worktree; ahí se valida con `next build --webpack` y el build completo al integrar en el repo principal.

## Limitaciones conocidas de Codex (sandbox en Windows)

- `.agents/`, `.codex/` y `.git/` son de solo lectura **por diseño** del sandbox: Codex no puede escribir sus propias instrucciones. Por eso la copia de skills la hace el despachador.
- En la T-017 de otro proyecto también falló escribir en `docs/` (EPERM), sin causa documentada. Si una tarea de Codex escribe docs y se traba así, conviene reasignarla a Cursor o Claude.
- Las pruebas de punta a punta (git y npm en carpetas temporales) no corren en el sandbox: se saltean con `ORQ_AGENTE` y las corre el despachador al integrar.
- **Python (K-002):** el sandbox corre los comandos con otros usuarios (grupo `CodexSandboxUsers`). Un venv cuyo Python base está en tu perfil (`AppData\Local\Programs\Python\…`) da "Access is denied": esa carpeta solo la lee tu usuario y el `python.exe` del venv redirige al base. Los `.exe` propios del venv (`ruff.exe`) y node sí corren. Antes de lanzar a Codex, el despachador lo prueba con `codex sandbox` (sin modelo ni cuota). Si está bloqueado, deja en `despachador.log` el `icacls … /grant "CodexSandboxUsers:(OI)(CI)RX"` que lo habilita y le avisa a Codex que no tilde criterios que necesiten ese Python. Otra salida: recrear el venv con un Python instalado para todos los usuarios.

## Integración con tope (K-004)

- Tests y `npm ci` corren con la salida a `logs/T-NNN-integracion.log`, sin pipes: un proceso que quede vivo con esa salida (un server, un watcher) ya no deja al despachador esperando para siempre.
- Cada comando tiene tope (`max_minutos_integracion`, 30 por defecto). Pasado el tope se corta el árbol de procesos entero y la tarea queda `bloqueada` con el motivo.
- `despachador.log` anota cada paso (tests, merge, dependencias): si algo tarda, se ve dónde está.
- Si el despachador se cortó con la tarea ya hecha, `node scripts/despachar.mjs --integrar T-NNN` integra la rama igual que él (tests, verificar, merge y borrado seguro del worktree). No hace falta mergear ni borrar a mano.
- Los comandos de git tienen tope de 5 min y no relanzan el grafo de Graphify (se rehace en el próximo commit normal).

## Skills de la tarea

- Cada tarea puede pedir skills en `skills:`. La orquestadora las pone al crearla con `--tipo` (tabla en `config/skills.yaml` → `por_tipo`). Se piden solo donde suman: las de diseño en pantallas, TDD en lógica, etc.
- Antes de lanzar, el despachador verifica que estén instaladas para esa herramienta (Claude lee `.claude/skills/`; Codex y Cursor, `.agents/skills/`). Si falta una, no gasta cuota: la tarea queda bloqueada.
- En el primer mensaje le pide a la IA que lea el `SKILL.md` de cada una antes de empezar.
- Al cerrar, busca en el registro completo de la IA que las haya abierto (lectura del archivo o herramienta Skill de Claude). Si falta alguna, no integra: la tarea queda bloqueada con el motivo y la rama queda para revisar.
- Solo cuenta lo que la IA hizo (el comando de Codex, los args de Cursor, el tool_use de Claude), no lo que leyó: si la tarea o AGENTS.md nombran la ruta de una skill, leerlos no es usarla.
- Medido antes del cambio (14/10/2026): 27 de 47 tareas despachadas habían abierto alguna skill de trabajo. Codex 25 de 32; Cursor 2 de 14.

## Dependencias (K-008)

- Una dependencia cuenta como cumplida cuando está `hecha` **y**, si pasó por el despachador, su rama `orq/T-NNN` ya entró a main. La IA marca `hecha` desde su worktree antes de los tests y el merge: en ese rato la dependiente no arranca, porque saldría de un main sin ese código.
- Lo calcula `build-state` (`dependencias_listas`, y `sin_integrar` en la tarea), así que vale igual para el despachador, el panel y una IA que busca su siguiente tarea. Una tarea hecha a mano no tiene rama: cuenta con `hecha`.
- Si una tarea queda `hecha` con la rama sin integrar, aparece una alerta: sus dependientes esperan hasta que alguien la integre (`node scripts/despachar.mjs --integrar T-NNN`).
- `despachar --una T-NNN` cuya dependencia se está integrando en otra corrida espera el merge, con tope `max_minutos_integracion`.
