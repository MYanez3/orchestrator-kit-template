# Marcadores

Las IAs trabajan con `{{EMAIL}}`, `{{TELEFONO}}`, etc. y nunca ven el dato sensible real. Script: `scripts/marcadores.mjs`.

1. **Datos:** copiá `config/datos.plantilla.yaml` a `~/.orq/datos.yaml` y completá **esa copia**. Es una sola para todos los proyectos y vive fuera de cualquier repo. Cada clave es un marcador; el valor es un texto o una lista de variantes. (Un proyecto puede tener su `private/datos.yaml`, que tiene prioridad; `ORQ_DATOS` apunta a otro archivo.)
   - **`sensibles`** (DNI, teléfono, mail, dirección): se tapan al tokenizar y frenan cualquier commit.
   - **`publicos`** (nombre, LinkedIn): las IAs pueden verlos y en un commit solo avisan. `verificar --estricto` los frena también (por ejemplo, antes de publicar algo de verdad).
   - Sin secciones (formato viejo), todo cuenta como sensible.
2. **Tokenizar:** `node scripts/marcadores.mjs tokenizar private/cv.md` deja `seguro/cv.md` sin los datos sensibles (`--todo` tapa también los públicos). No importan mayúsculas, tildes ni espacios. Si encuentra algo que parece un mail o un teléfono sin marcador, avisa.
3. **Trabajar:** las IAs leen `seguro/` y escriben con marcadores.
4. **Completar:** `node scripts/marcadores.mjs completar seguro/carta.md` deja `private/salida/carta.md` con los datos reales, para que lo revises vos. Nunca escribe fuera de `private/`.
5. **Verificar:** `node scripts/marcadores.mjs verificar` revisa todo el repo. El hook pre-commit corre `verificar --staged` y frena el commit si encuentra un dato sensible.

Garantías:
- El script nunca imprime un valor personal: solo claves, archivos, líneas y cantidades.
- **Claude Code** tiene bloqueada la lectura de `private/`, `~/.orq/datos.yaml` y `~/.orq/cloudflare.json` en `.claude/settings.json`.
- **Cursor** la tiene bloqueada por `.cursorignore` y `.gitignore`.
- **Codex** no tiene un bloqueo técnico: lo cubre la regla 3 de AGENTS.md.

Límite: los marcadores tapan **identificadores**. La experiencia, las empresas y las fechas de un CV siguen siendo personales: por eso `seguro/` tampoco va a git.

Ver [[formato-tareas]] y [[graphify-vs-obsidian]] (opción 4).
