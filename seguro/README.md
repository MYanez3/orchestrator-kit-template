# seguro/

Versiones **tokenizadas** de lo que hay en `private/`. Los identificadores (nombre, mail, teléfono, documento, perfiles) están reemplazados por `{{CLAVE}}`.

- Las IAs leen de acá, nunca de `private/`.
- Git ignora todo salvo este README, porque el resto del contenido (experiencia, empresas, fechas) sigue siendo personal.
- Se genera con `node scripts/marcadores.mjs tokenizar private/<archivo>`.
- Si el script avisa "posible … sin marcador", agregá ese dato a `private/datos.yaml` y volvé a tokenizar.
