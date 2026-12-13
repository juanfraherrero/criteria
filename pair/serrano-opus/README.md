# Serrano · Qué le pasa a Claude cuando escribís “pistahco”

[Abrir la demo local](./demo.html) · [Consignas y commits](./plan.json) · [Resultados de código](./codigo.json) · [Parches](./parches/) · [Resultados de diseño de pruebas](./results.json)

**Usaría el buscador para mostrar una regresión real de Serrano y CLUB20 para mostrar cómo se aprende una regla en el laboratorio.** El criterio de aceptación del buscador se puede rastrear a un commit de la tienda. La política de CLUB20 es ficticia, con síntesis y recuperación probadas localmente.

| Primer intento de implementación | Sin consejo | Con consejo fijo |
| --- | ---: | ---: |
| Buscador, test de cuatro correcciones de `1212b38` | 0/5 | 5/5 |
| Buscador, los seis tests de `catalog.test.js` | 0/5 | 0/5 |
| Mismo pedido con líneas reordenadas, test de `ba46b03` | 1/1 | 1/1 |
| Ahorro neto del envío, test de `2661c8d` | 1/1 | 1/1 |

En el buscador, los cinco controles devolvieron `null` para `pistahco` y las cinco implementaciones guiadas devolvieron `Pistacho natural pelado`. Los diez parches sugirieron Granola Golden para `cranola golde`. Quedó una falla común. Cada control pasó cuatro de seis tests y cada guiado cinco de seis. Son repeticiones del mismo ticket. No permiten generalizar la mejora a otros cambios ni garantizan el resultado de una corrida en vivo.

## Qué mostrar en 30 segundos

1. En **Escribir código**, dejá `pistahco`. “Le pedimos a Claude que programe el buscador. Al escribir pistacho invertí dos letras. ¿La tienda entiende qué quise comprar?” Mostrá qué devuelve cada implementación.
2. Abrí el consejo. “Joaco dejó una regla de una línea. Invertir dos letras vecinas cuenta como un error. Criteria la entregó antes de que Claude editara el código.” Cambiá de par. Las funciones corren en el navegador y las sesiones ya terminaron.
3. Probá `cranola golde`. “Acá hay dos errores. Serrano espera que la tienda no sugiera nada.” Mostrá qué queda pendiente. La evidencia es específica de cada caso.

## Cómo se midió el código

Se usó el clon de Serrano en `f050da3`, sin modificarlo. Los [11 mutantes](../../../serrano-lab/traces/regressions.js) sirvieron para elegir casos y pruebas de aceptación. Reproduje los resultados publicados de las 11 mutaciones, los seis pares del [piloto](../../../serrano-lab/traces/pilot/README.md) y los dos pares del [seguimiento](../../../serrano-lab/traces/probes/README.md) a partir de los archivos locales. Las corridas con Claude son nuevas.

- Un par por cada una de tres tareas, luego cuatro pares adicionales del buscador porque el primer par separó los resultados. Es una selección exploratoria. El primer par se incluye en las cifras. Cada sesión recibió una copia del árbol de Git anterior al cambio, sin historial posterior. No introduje mutantes en esas copias.
- Claude Code 2.1.346, Opus 5.5, esfuerzo alto, lectura y edición de archivos, sin shell ni MCP. Se comparó la primera entrega y se usó el archivo de tests del commit posterior en una copia separada. Se evaluaron los cambios en `lib` y `public`. Los tests que Claude escribió están en los parches y se excluyeron de la calificación. El caso focal es el test completo elegido por Joaco para cada regresión.
- Mismo ticket por par. En el control `THOUGHT_ADVISE=0`. En el otro lado se activó el hook Go `UserPromptSubmit` de Thought `c3f3a6c`. Verifiqué la salida del hook en cada sesión. Un servidor local devolvió el texto de [tasks.json](../../../serrano-lab/traces/pilot/tasks.json) mediante `adviceText`. La consigna de programación se adaptó a la tienda. En particular, “one-character typo” admite distintas interpretaciones. La definición del equipo aparece en su test posterior. El consejo revela esa definición.
- La importación de ambos tipos de consejo está marcada como `synthetic-fixture` en [index-on-vps.mjs](../../../serrano-lab/traces/index-on-vps.mjs#L79-L114). La selección se fijó para el experimento. La entrega por hook y las ediciones sí son reales. Queda abierta la pregunta de si Criteria aprendería y elegiría ese consejo por su cuenta. La etiqueta del hook sobre sesiones previas es texto estándar del producto.

## Otra tarea · ¿Qué consultas elegiría para probar el buscador?

En **Diseñar pruebas**, par 2, hacé clic en `garnolas golden 1 kg`. Las dos columnas de arriba muestran las cinco propuestas por sesión. Las de abajo ejecutan la misma consulta en dos versiones históricas de la tienda. En `46e82c6` no hay sugerencia. En `78ff639` aparece Granola Golden 1 kg, SKU G10. Probá el par 1 para ver el empate.

Usé la consigna de [probes](../../../serrano-lab/traces/probes/README.md) y su [consejo revisado](../../../serrano-lab/traces/probes/revision.json). El equipo registró que cuatro respuestas anteriores habían omitido el caso de plurales. La guía sugiere invertir letras dentro de un plural, conservar el peso y verificar la ambigüedad. Cada sesión nueva de Opus propuso cinco textos, sin herramientas. Medí si al menos uno deja al buscador sin sugerencia antes de la corrección y con una sugerencia después, tanto con los siete productos del ejercicio como con los 24 de la tienda. En la tienda completa exigí además que la sugerencia seleccione exactamente un SKU.

| Tanda | Sin consejo | Con consejo | Método |
| --- | ---: | ---: | --- |
| Exploración | 0/5 | 5/5 | Consejo dentro del mensaje. Elegí esta métrica después de ver las primeras respuestas. |
| Validación | 0/5 | 4/5 | [Plan previo](./validation/plan.json), mismo prompt por par, consejo por hook y sin reintentos. |

El error con el plural de una palabra registrada en singular es distinto del mutante artificial sobre “castañas”. En validación, el mutante de plural se detectó en 0/5 y 2/5 respectivamente. Para los cuatro mutantes juntos, los puntajes por par fueron 1–2, 1–1, 1–3, 1–3 y 1–3. Se evalúa la elección de ejemplos. Claude no vio los resultados del buscador ni diagnosticó o corrigió ese bug en esta tarea.

## Reproducir sin modelos

Conservar la carpeta en `shipba/thought/pair/serrano-opus`, junto al clon privado en `shipba/serrano-lab`. La demo HTML es autónoma. Para comprobar las mediciones con Git, Python 3 y Node 24 desde esta carpeta, ejecutar

```sh
node report.mjs
python3 verificar.py
```

El primer comando revisa hashes, formato y las respuestas guardadas, y regenera `results.json`. El archivo `delta.mjs` conserva el cálculo exploratorio original cuyo hash se registró en el plan. Usar `report.mjs` para reproducirlo con la estructura de carpetas actual. El segundo comando verifica las referencias antes y después, aplica cada parche en una carpeta temporal limpia y compara las pruebas con `codigo.json`. Si Node 24 no está en PATH, se puede definir la variable NODE con la ruta al ejecutable para Python. Los identificadores de sesión se abreviaron. Los archivos no contienen transcripciones privadas.
