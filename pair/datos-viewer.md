# Lo que ya hay en el viewer (leído por Claude, solo lectura, 12/12 ~16:30)

Repos analizados: `Joaco-gavernet/serrano-lab` y `juanfraherrero/roster-demo`. Ambos son privados y Nico todavía no tiene acceso.

## Replays existentes (74)

### roster-demo: Claude Opus 5.5 y Sonnet 5.5, 3 corridas por lado, `make check` en todas
| Tarea | Resultado |
|---|---|
| 12 "Add tests for the users table rendering" | Los dos pasan. Con: 4–5 turnos. Sin: 5–6 turnos. |
| 4 "Add an Export CSV button" | Los dos pasan `make check`, pero **2 de las 3 corridas "con" tienen patch=0** (2–3 turnos): no escribieron código. Probablemente el insight `intent` le hizo preguntar en vez de implementar. Si se mira solo el costo, es una "victoria" engañosa. |
| 8 "Add GET /api/teams" | Empate (6–7 turnos contra 7–8). |
| 31 (Sonnet) "GET /api/users/search" | Tests ocultos: 4/4, 3/4, 4/4 con contra 4/4, 3/4, 3/4 sin. Juez: 2 win y 1 tie. Es la única señal de calidad, y es chica. |

**Conclusión: no hay ningún caso donde Claude falle sin Criteria y pase con Criteria.** Las diferencias son de turnos y costo.

### serrano-lab: todo con gpt-6.2-sol, ninguna corrida de Claude
- `sol-pilot`: 12/12 en los dos lados.
- `probe-*`: casi todo empatado.
- `regressions` (10 tareas): "con" pasa y "sin" falla en todas, pero con turns=1, cost=0 y patch 1 contra 0. **No parecen corridas reales de un agente**: el lado "sin" no escribió código. No las usaría como evidencia.

## Insights activos de serrano-lab (12)
Son reglas sutiles de corrección que salieron de fallas anteriores. **Son los mejores candidatos para que Claude falle sin Criteria**:
- Buscar el receipt **dentro de la transacción** antes de tocar el stock (el retry no debe debitar stock dos veces).
- Recalcular el quote dentro de la transacción y rechazar un total que cambió antes del pago.
- Comparar el monto descontado con 50000 usando **menor estricto** (el borde exacto de $50.000).
- Ordenar las líneas por SKU para comparar el pedido (un retry con líneas invertidas devuelve el receipt original).
- Normalizar a **NFD** y sacar diacríticos para buscar sin acentos.
- Aceptar una sola transposición de letras adyacentes y sugerir solo si el nombre es único.
- Sugerir un pack para envío gratis solo si el total final baja.
- Guardar la entrega real en el receipt (costo cero ≠ retiro).
- Precio por kg: convertir gramos antes de dividir.
- Import: sumar la cantidad existente y las filas repetidas antes de chequear stock; rechazar la lista entera si una fila es inválida.

Coinciden 1 a 1 con las 10 tareas de `regressions`. **Propuesta:** correr esas tareas con **Claude** (Opus 5.5), 5 corridas por lado, con los tests de `traces/regressions.js` del repo serrano-lab (`npm run regressions`), y elegir las que separen. Las candidatas más fuertes son las de concurrencia e idempotencia (`retry`, `quote-change`, `line-order`) y la del borde de $50.000 (`shipping`), porque un modelo fuerte suele no ver esas trampas si nadie se las dice.

Bloqueante: Nico necesita acceso a `Joaco-gavernet/serrano-lab` (privado).

## ACTUALIZACIÓN: ya tenemos el repo serrano-lab (clonado en /Users/narias/shipba/serrano-lab)
Lo dice el propio README de Joaco, y es clave para no prometer de más:
- **"The eleven regression pairs compare code versions. They provide no evidence of model improvement."** `npm run regressions` es *mutation testing*: copia el repo, inyecta UNA falla sutil (por ejemplo `<` → `<=` en el borde de $50.000, o sacar `.replace(/\p{M}/gu,'')`) y corre el test puntual sobre la versión rota y la sana. **No corre ningún agente.** Por eso las corridas "regressions" del viewer tienen turns=1 y cost=0.
- **Pilot (`traces/pilot/`):** 6 pares de sesiones reales de GPT-6.2 Sol low con y sin el tip. **Empataron los 6 (12/12).** Sin ventaja medida.
- Gran parte de los traces de serrano en Thought son **sintéticos**: 184 escenarios guionados, timings sintéticos. La metadata dice "Claude Code" pero "No Claude model ran".

**Lo valioso para nuestro experimento:** `traces/regressions.js` ya trae 11 casos con el archivo, el test puntual, la línea correcta (`source`), la falla sutil (`mutant`) y el mensaje de error. Es un catálogo listo de **trampas reales** con su test de aceptación. Idea de diseño: aplicar el mutante (o borrar la protección), sacar el test puntual del árbol que ve el agente, darle a Claude una tarea natural que toque esa zona, y medir con el test oculto si la trampa vuelve. Hacerlo 5 veces por lado: sin Thought y con el insight correspondiente inyectado (los 12 insights activos de serrano mapean a estos casos).
