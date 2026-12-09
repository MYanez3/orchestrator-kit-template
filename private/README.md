# private/

Todo lo que está en esta carpeta, salvo este README, lo ignora git (ver `.gitignore`).

- **Sí va acá:** datos personales que las IAs necesitan leer, como el CV, la experiencia o las preferencias de búsqueda (fase 2).
- **No va acá:** contraseñas, tokens ni API keys. Esos quedan en tu gestor de contraseñas.
- **Regla para las IAs:** leer lo justo, nunca copiar el contenido a tasks/, handoffs/, docs/, commits ni logs. En una tarea se escribe "ver private/cv.md", no el dato.

Para comprobar que git lo ignora:

```bash
git check-ignore -v private/cualquier-archivo.md
```
