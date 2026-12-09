# Plantilla pública

Copia limpia del kit para pasarle a otra gente: `npm run plantilla` (o `node scripts/exportar-plantilla.mjs --a <carpeta>`).

- **El kit no se toca:** el script lee de acá y escribe en otra carpeta (`destino` en `config/plantilla.yaml`, por defecto `../orchestrator-kit-template`). Si esa carpeta ya existe, reemplaza todo menos su `.git`, así se actualiza el repo de la plantilla con un commit normal.
- **Qué viaja:** los archivos del kit (los mismos que copia [[sincronizar]]) más `extra`.
- **Qué no viaja:** tareas, handoffs y specs propios, `reportes-kit/`, logs, historial de consumo, `docs/investigacion/`, lo de `private/` y `config/plantilla.yaml`.
- **Qué se regenera:** `config/ai-budget.yaml` (misma estructura, sin planes ni consumo), `config/proyecto.yaml` (sin repos) y `config/proyectos.yaml` (solo el kit).
- **Limpieza:** se aplican los `reemplazos` de `config/plantilla.yaml` (rutas, usuario de GitHub, URL del panel, nombres de proyectos). Si queda alguno de los `prohibidos`, falla. Al final corre `marcadores.mjs verificar --estricto` con tus datos de `~/.orq/datos.yaml`.
- `config/plantilla.yaml` es solo tuyo: tiene tus identificadores y nunca sale del kit.

- **Publicada** en https://github.com/tu-usuario/orchestrator-kit-template (pública, marcada como Template repository; T-048). Para actualizarla: `npm run plantilla`, y en la carpeta de destino un commit normal y `git push` (siempre con OK del humano).
- El video del README es `docs/media/orchestrator-kit.mp4`: en GitHub un mp4 guardado en el repo solo se descarga ("View raw"); por eso el README muestra `docs/media/orchestrator-kit.gif` (la apertura, 4,6 s) enlazado al mp4 (T-059).

Ver [[index]].
