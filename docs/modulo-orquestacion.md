# Módulo Orquestación

`modules/orquestacion/`: un web component (`<orquestacion-panel>`) sin dependencias. **Solo lee `orchestration-state.json`.** No conoce tasks/ ni ninguna app.

- **Grafo:** la orquestadora en el centro con el avance global; alrededor Claude Code, Cursor, Codex y el Humano.
- **Cada herramienta muestra:** su tarea actual, el modelo, el % de avance, la cola y el % de la ventana de consumo más cargada.
- **El Humano muestra:** las aprobaciones pendientes.
- **Aristas:** se animan cuando la herramienta está trabajando. Los handoffs abiertos son curvas punteadas.
- **Panel lateral:** alertas de presupuesto, barras de consumo por ventana y log de eventos.

Solapas (con `#consumo` o `#codigo` en la URL se abre directo esa):
- **Orquestación:** el grafo de nodos de arriba.
- **Consumo:** una tarjeta por agente con link al panel oficial de uso (`panel_url` en ai-budget.yaml), dónde se mira cada uno, las ventanas y el historial de `config/consumo-historial.jsonl`.
- **Código:** resumen del grafo de [[graphify]] (lo más conectado, las comunidades y las conexiones sorprendentes) y el `graph.html` interactivo embebido. Atributo opcional `graph-src` para otra ruta.

Uso:
- En vivo: `npm run panel` → http://localhost:4173 (regenera el JSON en cada cambio).
- Demo: `?demo` en la URL.
- Sin servidor: abrí `index.html` y usá "Cargar JSON" o arrastrá el archivo.
- Para embeberlo en otra app (por ejemplo la PWA de la fase 2):
  ```html
  <script type="module" src="orquestacion.js"></script>
  <orquestacion-panel src="/orchestration-state.json" refresh="5"></orquestacion-panel>
  ```

Ver [[flujo]].
