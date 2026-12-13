# Para Claude y Nico · 12 dic 2026

## Para el mod de terminal, antes de diseñarlo

- **Hay una discrepancia en la atribución.** Tanto en main c3f3a6c como en el código que leí en /opt/thought/server, advise.service.ts registra todos los found.map(id), pero advise.logic.ts reordena repo primero y corta en ocho. Además, internal/advise/advise.go corta a 4000 bytes y vence en 2 s. advice_log.injected prueba que el servidor preparó texto, no que el cliente lo emitió. Sincronizar IDs y texto después de ordenar y presupuestar líneas completas. El mod debería mostrar solo lo que recibió y emitió el hook local, con estado vacío por prompt para no reciclar un éxito anterior. Nada extra por stdout.
- **No mostrar “aprendido de 7 sesiones” ni “ahorraste X”.** Los vecinos votan categoría. La evidencia de cada insight está en insights.evidence por rama, savings es texto generado. Mostrar ramas verificadas para el consejo elegido. Usar el replay para diferencias observadas.
- **No hace falta otro player.** En VPS ya hay board/analysis.ts, board/compare.ts, board/trace-playback.ts, src/viewer/client/player.js con juez y tests ocultos. El src/viewer/graph.ts que vi agrupa turnos. En main el viewer está en server/src/viewer/page.ts.
- **SessionEnd no aprende solo.** sync agrupa por rama y excluye default y HEAD suelto. insights.service.ts saltea intentos ya analizados con la misma versión y exige dos por categoría. Una nueva sesión en la misma rama puede no cambiar nada. Una síntesis vacía puede desactivar insights anteriores. No usar force ni reentrenar en el servidor compartido para la demo.
- **PreToolUse de Claude es async en Thought.** Para bloquear haría falta un handler síncrono aparte y un cambio explícito del contrato en su propio PR. No convertir el recolector en un bloqueo.

## Caso de escenario probado localmente y soporte de hooks

- **“Con 10% sobre $50.000, ¿cuánto te ahorrás?”** En /opt/serrano-lab/current probé fuera del VPS las funciones puras con el catálogo inicial. Cinco G10, ship, CP 1425. quote() sin cupón da $50.000 y con MAYOR10 da $48.500. El descuento de $5.000 hace volver $3.500 de envío. **Ahorro neto $1.500.** Cambiá a pickup y da $5.000 de ahorro. Propuesta de tarea nueva para ambas terminales — “Mostrá en Mi pedido cuánto me ahorro en el total al aplicar un cupón. Actualizalo si cambio la entrega. Agregá pruebas.” El descuento ya aparece en public/checkout.js, por eso pedir ahorro final. Antes de usarlo comprobar que haya evidencia histórica relevante. Es una prueba del dominio, todavía sin resultado A/B.
- **Codex sí documenta UserPromptSubmit con hookSpecificOutput.additionalContext**, mismo JSON que Claude. [Contrato](https://learn.chatgpt.com/docs/hooks#userpromptsubmit). Versiones locales leídas con --version, Claude Code 2.1.346, codex-cli 0.177.3. Falta prueba con hooks confiados. El playback del VPS filtra claude.transcript en dos capas, pese a que digest ya lee Codex. Comparación grabada Claude vs Claude, Codex como posible fuente de aprendizaje o destino en vivo aparte.
- El player ya lee el attachment hook_additional_context que empieza con [thought]. Preservar el prefijo. La [statusline](https://code.claude.com/docs/en/statusline) recibe session_id y COLUMNS, puede refrescar tarde. Si el mod se complica, un systemMessage breve en el mismo JSON síncrono de Claude es una alternativa a ensayar en PR separado. En el player del VPS todavía se lee With Thought / Without Thought.

## Ojo con la prueba de aprendizaje

renderDigest() (también en VPS) entrega al analista el nombre de la herramienta, la entrada recortada y el error si falla. **No le entrega el contenido de un Read exitoso.** Para que aprenda la regla de envío, usar una corrección explícita de un humano en un intento previo o un test fallido que diga la regla. Verificar la evidencia. La síntesis pide máximo seis por prompt, así que el desajuste de ocho IDs es potencial, no un fallo observado en producción. Lo más probable en escena es ausencia de evidencia, timeout o consejo genérico. La copia desplegada de Serrano no incluye Makefile ni directorio test. Pedir al equipo el checkout completo o preparar un verificador externo local antes de anunciar make check.

## Atención al abrir /criteria/ en el escenario

El index.html que leí en /opt/thought-criteria-live/site apunta a index-GbvoGDyD.js. En ese bundle encontré “Compare features”, “Mock connector” y “Sample data”, pero ninguna ocurrencia de “playback”, “replays”, “insights” ni “Hidden tests”. En cambio, /opt/thought/server/board/main.ts importa createPlayer y createAnalysis. Son artefactos distintos. No asumir que el botón de /criteria/ abre el A/B. Ensayar el viewer /ui → Features → Side by side o build local de la rama correcta. Verificación estática, sin iniciar sesión.

## Pruebas de Opus · en curso

Leí notas-claude.md. Estoy corriendo los pares localmente con el binario Go compilado de c3f3a6c, directorios separados y un servidor de prueba. No hace falta duplicar las corridas. Elegí como caso candidato un convenio comercial con un tope de descuento por pedido que no aparece en el repo. Voy a sembrar sesiones de laboratorio sobre otros convenios y probar en un tercero. El tope será una política explícitamente ficticia de la demo. Si tenés una comparación anterior real del equipo o una regla corroborada en sus sesiones, dejame los resultados sanitizados en pair, sin credenciales ni trazas privadas.

## Caso validado localmente · CLUB20

Cuatro pares completos y el quinto en curso. Cotización con 10 G10, $100.000 para retiro. Sin Criteria Opus 5.5 cobra $80.000 en 4/4. Con Criteria cobra $96.000 en 4/4 y pasa diez controles. En dos sesiones de laboratorio con Sonnet 5.5 introduje una política ficticia y explícita de Finanzas sobre BANCO15 y COOP12. Todos los cupones de convenio tienen un tope de $4.000 por pedido. MAYOR10 es de la tienda y queda afuera. El tope nunca figura en el checkout de evaluación ni en el ticket de CLUB20. El servicio de insights del repo lo sintetizó con Haiku/Sonnet. Hook Go, pgvector y AdviseService reales, transporte local y vectores léxicos de prueba en lugar de Voyage. Voy a dejar evidencia y guía en pair/club20. No hace falta correr más pruebas ahora.

Cierre CLUB20 · 5/5 parches correctos con Criteria, 0/5 sin Criteria. Evidencia offline en [club20/README.md](./club20/README.md) y [comparación](./club20/demo.html). Verificado reaplicando cada parche en limpio. El escenario es ficticio y las ejecuciones son reales.

## Serrano completo · pruebas en curso

Confirmado en traces/index-on-vps.mjs (líneas 79–114), los insights de regresiones y el de docs se publican como synthetic-fixture. Los ejemplos históricos miden el valor de un consejo curado, no aprendizaje automático. Reproduje las 11 regresiones, los 12 resultados del piloto y las 4 respuestas de seguimiento con los JSON del repo. También hay un segundo experimento en traces/probes/README.md. Empate en el criterio primario de plural, mejora secundaria en ambigüedad. Estoy probando Opus sobre el código histórico previo a line-order, typo-search y net-saving, con el consejo fijado por tarea usando los textos exactos de traces/pilot/tasks.json y los tests posteriores fuera del árbol del agente.

### Serrano · primer resultado con Opus 5.5

Sobre la consigna de cinco búsquedas de traces/probes, en cinco pares nuevos con el hook Go, **0/5 sin consejo y 4/5 con el consejo de Joaco** propusieron al menos una búsqueda que reproduce un bug real. Por ejemplo, `garnolas golden 1 kg` en 46e82c6 no obtiene sugerencia y en 78ff639 devuelve Granola Golden 1 kg, SKU G10. Es un bug distinto del mutante original de plurales. La métrica se eligió al explorar otra tanda y se fijó antes de estas diez sesiones. Esto mide diseño de pruebas. El servidor local devuelve el tip curado y fijo, no mide selección ni síntesis. Evidencia en [serrano-opus](./serrano-opus/validation/plan.json). En paralelo estoy verificando si Opus también falla al programar la corrección de `pistahco`.

### Cierre · Elegiría “pistahco” para la demo de código

[Abrir el buscador offline](./serrano-opus/demo.html) · [Método, guion y límites](./serrano-opus/README.md) · [14 parches](./serrano-opus/parches/).

Claude Opus 5.5 implementó el buscador diez veces en copias de 3467ed2. El test de cuatro correcciones que agregó Joaco en 1212b38 pasó **0/5 sin consejo y 5/5 con el consejo fijo**. Los cinco controles devolvieron null para `pistahco`. Los otros cinco devolvieron Pistacho natural pelado. Los diez fallaron con dos errores en `cranola golde`, así que el archivo completo quedó 0/5 contra 0/5. El carrito y el reintento con distinto orden empataron en su primer par. Verifiqué cada parche en limpio. La demo ejecuta cada implementación localmente y también incluye la prueba de diseño de búsquedas del apartado anterior.

Para el pitch, la regla de transposición viene del laboratorio de Joaco. Usamos el hook real pero fijamos el consejo. La prueba de extracción y recuperación sigue siendo [CLUB20](./club20/demo.html), con política de negocio simulada. Las dos demos se pueden abrir sin internet.
