# Criteria · ¿Cuánto te ahorrás con un cupón del 10%?

**Propuesta para Nico, Joaquín, Juan Francisco y Claude · 12 de diciembre de 2026 · Demo del 13 en Buenos Aires**

Abrí con una pregunta que pueda responder todo el jurado. “El carrito suma $50.000, el envío es gratis y aplico un cupón del 10%. ¿Cuánto me ahorro?” Dejá que alguien diga cinco mil. **Se ahorra $1.500.** Al bajar del umbral vuelven $3.500 de envío. Ahora mostrá cómo una corrección que recibió un agente llega al de otro compañero justo antes de programar.

La frase que quiero que recuerden es **“¿Cuántas veces tiene que aprender tu empresa la misma regla?”** El comprador inicial es quien lidera ingeniería en un equipo con varios agentes sobre el mismo producto. Puede evaluar un piloto por tareas aceptadas sin correcciones humanas, con las pruebas de su propio negocio.

### Qué está comprobado

Probé localmente la función pura `quote()` con copias temporales de `lib/checkout.js`, `lib/products.js` y `public/terms.js` de `/opt/serrano-lab/current`. Catálogo inicial, cupón `MAYOR10`, granola `G10`, CP 1425 para envíos. Estos son resultados del checkout existente. **Falta medir a los agentes** y verificar si hay un insight histórico que enseñe esta regla. No consulté sesiones, credenciales ni datos privados de la API.

| Carrito | Sin cupón | Con cupón | Ahorro final |
|---|---:|---:|---:|
| 5 × G10, envío | $50.000 | $48.500 | **$1.500** |
| 5 × G10, retiro | $50.000 | $45.000 | **$5.000** |
| 4 × G10, envío | $43.500 | $39.500 | $4.000 |
| 6 × G10, envío | $60.000 | $54.000 | $6.000 |
| 1 × G10, envío | $13.500 | $12.500 | $1.000 |

El último caso comprueba otra sutileza. El mínimo de compra se controla **antes** del descuento y el envío gratis **después**. En `public/checkout.js`, `refreshQuote()` ya muestra el descuento bruto. La tarea nueva consiste en explicar el efecto sobre el total. Es importante conservar ambas cantidades.

### Qué reutilizar y dónde abrirlo

- **Local, main c3f3a6c.** Leí las dos guías AGENTS, los cuatro documentos del brief y el código. `server/src/viewer/page.ts` ya tiene comparación y reproductor. `server/src/viewer/playback.ts` reconoce el adjunto `hook_additional_context` con prefijo `[thought]`. Mantener ese prefijo aunque la marca visible sea Criteria.
- **Fuentes del VPS, inspección de solo lectura.** En `/opt/thought/server`, `board/main.ts` importa `src/viewer/client/{features,player}.js`. Ya existen velocidades 1×, 4× y 16×, resultados de pruebas ocultas y juez ciego si se cargaron. `board/model.ts` relaciona evidencia por rama. `src/viewer/graph.ts` agrupa turnos. El digest contempla Codex, pero tanto la consulta de playback de `viewer.service.ts` como `playback.ts` filtran Claude. Usaría Claude en ambos lados de la carrera.
- **Interfaz publicada.** El HTML de `/opt/thought-criteria-live/site` apuntaba a `index-GbvoGDyD.js`. Encontré “Compare features”, conectores de muestra y ninguna referencia a playback, replays o pruebas ocultas en ese bundle. Es una lectura estática. Ensayar la ruta exacta en `/ui` → Features → Side by side o usar un build local probado de la rama de Juan Francisco. Evitar depender de que los tres árboles coincidan.
- **Límite de la prueba.** El directorio desplegado de la tienda no trae el Makefile ni la suite del repo. El endpoint de replays recibe resultados de un ejecutor externo. No encontré ese ejecutor en main. Conseguir la copia de trabajo y el ejecutor del equipo es la primera dependencia. Sin ellos se puede mostrar el cálculo local, la procedencia y un replay existente con su propia tarea.

## Ranking para mañana

Estimaciones en horas-persona para prototipos acotados con pruebas dirigidas. Las ideas 1 y 2 constituyen la demo mínima. La 3 suma un segundo momento en vivo si queda margen. Las rutas de Thought son relativas al repo. Los archivos propuestos se indican como nuevos.

| Puesto | Idea | Impacto / 5 | Técnica / 5 | Horas | Decisión |
|---|---|---:|---:|---:|---|
| 1 | Dos agentes y una caja registradora que decide | 5 | 5 | 4–6 | Imprescindible |
| 2 | Del consejo en terminal a la corrección original | 5 | 4 | 3–5 | Imprescindible |
| 3 | Hacer caducar un consejo delante del jurado | 5 | 4 | 2–4 | Tercera escena |
| 4 | Una corrección cruza de Claude a Codex | 4 | 4 | 3–5 | Suplente de 3 |
| 5 | Aprender en escena con dos intentos | 5 | 5 | 6–9 | Ensayar fuera del pitch |
| 6 | Intervenir antes de repetir un error | 4 | 4 | 4–6 | Solo con regla inequívoca |
| 7 | Probar dos versiones de un skill | 3 | 5 | 6–10 | Apéndice técnico |
| 8 | Mostrar por qué ganó un consejo | 3 | 3 | 2–4 | Reemplaza el mapa 3D |
| 9 | Exportar pares evaluados | 2 | 4 | 3–5 | Para preguntas sobre RL |

### 1 · Dos agentes y una caja registradora que decide

**Qué se ve.** Dos terminales con el mismo pedido y un único carrito grande debajo. Mientras los agentes trabajan, el público hace su propia predicción. Al final se cambia de envío a retiro. El número tiene que cambiar instantáneamente y coincidir con dos cotizaciones reales. Hasta alguien que nunca usó Claude entiende el resultado.

> Mostrá en Mi pedido cuánto ahorro en el total al aplicar un cupón. Actualizalo si cambio la entrega y agregá pruebas.

**Implementación · 4–6 h.** Tomar dos copias aisladas del mismo commit de Serrano y el mismo modelo, esfuerzo, herramientas, presupuesto, instrucciones y estado inicial. Separar memoria, configuración de prueba, SQLite y sesiones. Mantener el mismo `origin` reconocido por `internal/gitref/gitref.go`. Activar la captura en ambas. A la izquierda `THOUGHT_ADVISE=0`, a la derecha consejo habilitado. Congelar los insights antes de correr. La tarea de evaluación queda fuera de la síntesis.

En un verificador local nuevo, `scripts/demo/serrano-acceptance.mjs`, fuera del alcance de los agentes, calcular el valor esperado con la versión base de `quote` dos veces, con y sin cupón. Leer el **ahorro mostrado** por cada parche en el navegador y compararlo con esa diferencia. Verificar también quitar el cupón, alternar entrega sin recargar y conservar el total original. Reutilizar Playwright del checkout completo si está disponible. Un test que solo invoca el cotizador base daría verde aunque falte toda la interfaz.

Guardar en `server/src/analysis/replays.ts` mediante el contrato existente `POST /v1/analysis/replays` de la instancia de demo. Usar `evaluation.hiddenPassed/hiddenTotal` y `testsRun` cuando corresponda. El detalle por caso puede quedar en un JSON local junto al video. Zod rechaza campos nuevos. Si falta `make check`, usar un panel local con el nombre real del verificador y dejar sin publicar ese replay en vez de inventar el booleano obligatorio.

**Riesgo.** Los dos pueden acertar. Si empatan en calidad, mostrar las lecturas previas o las correcciones que efectivamente difirieron. Si empatan en todo, decirlo. No prometer 20 turnos. Con menos de una hora para ensayar priorizar un par existente bien documentado.

**Guion de 30 s.** “Los dos reciben el mismo ticket. ¿Cuánto debería decir acá? El descuento es de cinco mil. Pero el cupón hace volver el envío. Ahora miren este número al elegir retiro. La propia tienda nos permite probar cuál de los dos entendió las dos situaciones.” Mostrar ambos resultados, incluido un empate.

### 2 · Del consejo en terminal a la corrección original

**Qué se ve.** Al enviar el prompt aparece una sola línea en la terminal derecha. Por ejemplo, `Criteria · Free shipping uses the discounted subtotal · 2 sources`. Un atajo abre una corrección anterior y la rama que la respalda. Ese texto y esa cantidad son ilustrativos. Mostrarlos solo si existen. Claude se ocupa de la terminal. El trabajo crítico es que la atribución sea cierta.

**Implementación · 3–5 h.** En `server/src/advise/advise.repository.ts`, recuperar también `evidence` y `appliesWhen` de los candidatos. En `advise.logic.ts` producir texto y lista de IDs desde la misma selección ordenada, limitada a ocho y a 4.000 bytes UTF-8 con cabecera y líneas completas. Para este experimento elegir una sola regla revisada y pertinente, identificada por ID, y explicitar esa selección en el manifiesto. En `advise.service.ts` registrar solo lo seleccionado y devolver metadatos opcionales al binario. Resolver ramas contra intentos del mismo repo antes de contar fuentes. Una rama con varias sesiones no identifica por sí sola a una persona.

En `internal/advise/advise.go` y `cmd/thought/hook.go`, conservar `Ask` compatible, preparar un recibo privado por sesión y prompt bajo `$THOUGHT_HOME` y reemplazarlo atómicamente. Limpiar el estado al comenzar cada prompt, también con consejo deshabilitado. Escribir el recibo de emisión solo si salió el único JSON del hook. La statusline lee el último recibo de su sesión sin red, acorta el texto según el ancho y elimina caracteres de control. Si falla el adorno, el agente sigue. Para corroborar la entrega, abrir el adjunto del replay en `server/src/viewer/playback.ts`. El panel de procedencia puede usar una ficha local revisada con rama, sesión abreviada y paso. No hace falta exponer trazas crudas.

**Riesgo.** Hoy el log guarda todos los candidatos y el texto se corta después. El prompt de síntesis pide hasta seis, pero el esquema no lo impone. Además el cliente puede vencer a los dos segundos. Distinguir “preparado”, “emitido” y “visible en la traza”. Los siete vecinos votan categoría, no prueban siete fuentes. `savings` es una estimación redactada por el modelo.

**Guion de 30 s.** “Fíjense en el primer segundo, antes de que lea un archivo. Entró una regla. La abro. Acá está la corrección que recibió el agente del otro desarrollador y acá el intento que la respalda. Volvamos al prompt de hoy. Nadie le escribió esa regla.”

### 3 · Hacer caducar un consejo delante del jurado

**Qué se ve.** El jurado elige cambiar la política de envío. La regla, antes visible, pasa a `Withheld · checkout behavior changed`. El sistema muestra un contraejemplo de un renglón. Es una demostración concreta de cuándo conviene dejar de usar memoria.

**Implementación · 2–4 h adicionales.** Para una regla revisada, asociar manualmente su ID a una prueba ejecutable conocida en un archivo nuevo `scripts/demo/verify-advice.mjs`. Evaluar antes de la sesión, fuera del hook, dos snapshots locales de la tienda. A conserva el código original. B es una variante de laboratorio anunciada que calcula envío sobre el bruto. Con cinco G10 y cupón, A cobra envío y B lo bonifica. Guardar el dictamen por ID, repo y hash del contenido verificado. En el cliente de demo, antes de `ClaudeOutput`, emitir la única regla si el snapshot coincide y la prueba pasó. Un hash nuevo o resultado ausente deja esa regla en revisión. No ejecutar texto generado por el modelo. Mantener el recibo de la idea 2 coherente con la omisión.

**Riesgo.** Es un verificador escrito a mano para una política. Un ejemplo puede refutarla, pero pasar el ejemplo no garantiza que sea universal. Ante cambios de código durante la corrida no reutilizar el dictamen. Si falla el selector de snapshots, mostrar las dos pruebas locales rotuladas y omitir la inyección.

**Guion de 30 s.** “¿Y si mañana el negocio cambia? Probemos una versión donde el envío se decide antes del descuento. Mismo carrito, mismo prompt. Esta vez el envío vale cero. La experiencia anterior quedó vieja. Criteria la retira antes de que otro agente programe con esa suposición.”

### 4 · Una corrección cruza de Claude a Codex

**Qué se ve.** Un desarrollador corrigió a Claude. Otro abre Codex en el mismo repo con una pregunta relacionada y recibe la regla. Es la manera más corta de mostrar el alcance de equipo y la independencia del modelo.

**Implementación · 3–5 h.** El [contrato de Codex](https://learn.chatgpt.com/docs/hooks#userpromptsubmit) admite el mismo `hookSpecificOutput` con `hookEventName: UserPromptSubmit` y `additionalContext`. El esquema de `server/src/advise/advise.schemas.ts` ya acepta el agente. Generalizar `adviseClaude` en `cmd/thought/hook.go` detrás de una opción explícita en un PR propio. Preservar el registro de turnos en `internal/agent/codex/record.go`, el orden actual y el apagado global. Medir espera incluyendo Git e inventario. Para probar la transferencia usar una indicación inocua y distintiva de una sesión anterior y comprobar que Codex la recibe, con control desactivado y sesión nueva. Reservar el A/B para el mismo modelo.

**Riesgo.** El hook requiere confianza en `/hooks`. Verifiqué las versiones locales Claude Code 2.1.346 y codex-cli 0.177.3 con `--version`. No probé una sesión real. El [pie de Codex](https://learn.chatgpt.com/docs/developer-commands) permite seleccionar campos y el [changelog](https://learn.chatgpt.com/docs/changelog) documenta extensiones MCP condicionadas por configuración. Usar el recibo en un panel tmux si no está disponible. No depender de playback Codex.

**Guion de 30 s.** “Este error lo corrigió un compañero usando Claude. Abro una sesión limpia de Codex. Le pregunto cómo probaría el ahorro del carrito. Miren qué regla recibió y de dónde vino.” Mostrar la respuesta real y la evidencia.

### 5 · Aprender en escena con dos intentos

**Qué se ve.** Entra una corrección humana, se ilumina el segundo intento y aparece un candidato. La próxima sesión puede recibirlo. Es la semilla más espectacular y también la más dependiente de servicios externos.

**Implementación · 6–9 h.** En una instancia aislada, preparar una rama ya analizada y otra nueva con una tarea previa distinta del examen. Si faltan trazas, grabar dos ejercicios de preparación y rotularlos. Por ejemplo, trabajar la barra de envío y una sugerencia de packs. Incluir una corrección humana explícita sobre el umbral. `renderDigest()` de `server/src/analysis/digest.ts` muestra nombres, entradas y errores. El analista no ve el contenido de un `Read` exitoso.

Un coordinador de demo nuevo, `scripts/demo/learn-once.mjs`, espera ingestión de la sesión esperada, su último prompt y el cierre, comprueba estabilidad de eventos y ejecuta una sola vez `sync` y luego `insights`. Agrupar reintentos por repo, rama y sesión. Leer la evidencia nueva, validar ramas y categoría, aprobar el candidato y comprobar la siguiente consulta. Mostrar etapas reales. `analysis.service.ts` requiere GitHub, `link.ts` excluye default y HEAD suelto, `insights.service.ts` omite intentos analizados en la misma versión y sintetiza desde dos de igual categoría. El consejo necesita embeddings. No bloquear `SessionEnd`.

**Riesgo.** El flush puede llegar por lotes. Una sesión más sobre la misma rama no crea un intento nuevo. Categorías distintas, síntesis vacía o caída de un proveedor dejan la demo sin resultado. `replaceInsights()` desactiva los anteriores incluso con salida vacía. No usar `force` ni modificar el servidor compartido. A los 10 s de espera en escenario, pasar a una captura identificada del ensayo.

**Guion de 30 s.** “Miren este segundo intento. Acabo de corregir el orden del cálculo. Entró la sesión, encontramos otro caso y aparece esta propuesta. Revisamos sus dos fuentes. Ahora abro una tarea distinta y vemos si la recupera.” Si sigue pendiente, mostrar ese estado.

### 6 · Intervenir antes de repetir un error

**Qué se ve.** El agente intenta repetir un comando que ya falló de forma inequívoca. Aparece una explicación y puede corregir el rumbo. Para mañana arrancaría con una advertencia sobre una acción reproducida, sin bloquear por semejanza estadística.

**Implementación · 4–6 h.** Tomar `failedCommands` de `server/src/analysis/digest.ts` como candidatos. Exigir revisión, coincidencia exacta de repo y comando, precondición local vigente y una alternativa comprobada. Por ejemplo, un script de pruebas inexistente en esa versión del proyecto. Proponer un handler síncrono local separado del recolector de `internal/agent/claude/claude.go`, con configuración de prueba aislada y sin red. Probar en `cmd/thought/hook_test.go` y en una sesión interactiva. Si hay dudas, dejar pasar. Ignorar comandos compuestos.

**Riesgo.** Un test rojo suele ser intencional. Una negación inadecuada rompe el flujo. [Claude](https://code.claude.com/docs/en/hooks#pretooluse) y [Codex](https://learn.chatgpt.com/docs/hooks#pretooluse) admiten `permissionDecision: deny` y `permissionDecisionReason` dentro de `hookSpecificOutput` para llamadas compatibles. El recolector Claude actual es asíncrono y no puede denegar. Cambiar el contrato exige su propio PR. Si se implementa solo aviso, decir “avisó”.

**Guion de 30 s.** “El agente está por probar este comando. Ya falló en sesiones anteriores. En este checkout el script sigue ausente. Aparece la explicación junto con la alternativa. Miren el siguiente comando y su resultado.”

### 7 · Probar dos versiones de un skill

**Qué se ve.** Un diff de dos líneas agrega la condición que faltaba. Al lado aparecen los casos que recupera y cualquier regresión. Solo se propone al equipo una versión evaluada.

**Implementación · 6–10 h más las corridas.** Usar `server/src/analysis/insights.prompts.ts` y `insights.schemas.ts` para extraer un candidato. En un nuevo `scripts/demo/skill-eval.mjs`, comparar instrucciones actuales y candidata en copias desechables, desactivando advise en ambas para aislar el skill. Seleccionar sobre tareas de validación y reservar otra tarea intacta para evaluación final. Mantener la versión anterior ante regresión o empate sin beneficio. Guardar resultados como experimentos distintos y preparar únicamente un diff en inglés para revisión.

**Riesgo.** Un diff ganador en un ejemplo puede memorizar el examen. Esto demuestra una iteración inspirada en GEPA. La búsqueda evolutiva completa y la apertura automática de PR quedan fuera del día.

**Guion de 30 s.** “Este es el cambio que propone la experiencia del equipo. Antes de compartirlo, le damos un caso nuevo y otro que ya pasaba. Si arregla uno y rompe el otro, la regla se queda afuera.”

### 8 · Mostrar por qué ganó un consejo

**Qué se ve.** Siete barras representan los vecinos del prompt. Se apagan las que quedan debajo del umbral y se agrupan los votos. Otro prompt, de tema ajeno, deja el panel vacío si no hay coincidencia. El espectador puede seguir la decisión completa.

**Implementación · 2–4 h.** En la instancia local capturar la salida ya calculada por `server/src/advise/advise.repository.ts` y `pickCategory` en `advise.logic.ts`. Dibujar con HTML en un panel local nuevo o en `server/board/analysis.ts` de la rama del board. Mostrar alias, similitud coseno, suma por categoría y umbral configurado. No hay que volver a pedir el embedding. Separar visualmente votos de fuentes.

**Riesgo.** El 0,35 por defecto se calibró con pocos ejemplos. La similitud no es probabilidad. El log actual guarda un valor y no reconstruye siete vecinos. Una proyección 3D agregaría distorsión, dependencias y ensayo sin explicar mejor el voto. La selección actual tampoco compara automáticamente cada `appliesWhen` con el prompt.

**Guion de 30 s.** “Escribo una tarea. Estos intentos votaron y estos quedaron afuera. Ganó esta categoría. Acá están las ramas que sostienen la regla. Ahora pido algo de otro tema. Veamos si hay suficiente evidencia para intervenir.”

### 9 · Exportar pares evaluados

**Qué se ve.** Un botón abre una ficha con tarea, revisión base, dos resultados y la evidencia que justifica preferir uno. Sirve para responder qué podrían hacer con el historial acumulado.

**Implementación · 3–5 h.** Exportador local nuevo `scripts/demo/export-pairs.mjs` sobre `server/src/analysis/replays.ts` y `server/src/db/schema.ts`. Parear por repo, experimento, tarea y repetición. Verificar hash del prompt, commit, modelo y evaluación común en manifiesto externo. Preferir corrección demostrada, conservar empates y descartar pares incompletos. Emitir JSONL con identificadores opacos, puntajes y motivo, sin prompts, parches ni trazas crudas.

**Riesgo.** Sesiones de menor costo pueden ser abandonos. Estos registros sirven como índice de preferencias. Entrenar requiere ejemplos autorizados y un entorno reproducible con estado inicial, acciones y evaluador. No anunciar RL entrenado.

**Guion de 30 s.** “Estas dos ejecuciones arrancaron igual. Esta preferencia se puede auditar hasta la prueba que falló. Acá hay un empate que decidimos conservar. Esa distinción es lo que después permite armar un conjunto de evaluación.”

## Qué cambia después de revisar la investigación y la competencia

**Hooks y UX.** La [referencia de Claude Code](https://code.claude.com/docs/en/hooks#userpromptsubmit) permite contexto para el modelo y un `systemMessage` visible para el usuario en el mismo objeto síncrono. Este último se presenta como aviso. Reservarlo como alternativa ensayada si el mod no llega. La [statusline de Claude](https://code.claude.com/docs/en/statusline) recibe `session_id`, tiene actualizaciones agrupadas y conoce el ancho por `COLUMNS`. Evitar consultas remotas ahí. En ejecución no interactiva mostrar el recibo en tmux. La [referencia de Codex](https://learn.chatgpt.com/docs/hooks) permite contexto también en `PreToolUse`, pero no admite todas las decisiones de Claude, por ejemplo `ask`. Validar por agente.

**Investigación.** [GEPA](https://arxiv.org/abs/2507.19457) combina reflexión sobre trayectorias y búsqueda de candidatos con selección Pareto. [Automatically Learning Skills for Coding Agents](https://gepa.dev/blog/2026/02/18/automatically-learning-skills-for-coding-agents/) separa entrenamiento, validación y prueba y estudia transferencia entre agentes. Es el fundamento de las ideas 4 y 7. [TRACE](https://arxiv.org/abs/2606.13174) estudia cómo convertir correcciones en comprobaciones de ejecución, antecedente de 3 y 6. [Do Self-Evolving Skills Generalize to Held-Out Tasks?](https://arxiv.org/abs/2609.39148) encontró que solo 5 de 21 skills que mejoraron durante el entrenamiento conservaron toda la mejora al evaluar tareas nuevas. Es una razón para reservar el carrito de examen y evitar prometer porcentajes ajenos.

**Posicionamiento.** Si el jurado dice “esto ya existe”, responder con la prueba concreta que acaban de ver.

| Referencia | Qué ofrece según su documentación | Qué conviene mostrar de Criteria |
|---|---|---|
| [Raindrop 2.0](https://www.raindrop.ai/blog/introducing-raindrop-2/) | Investigación de fallos, reparación con agentes y generación de evaluaciones a partir de trazas | Cómo se transfiere una regla entre intentos de desarrollo antes de la primera herramienta |
| [TracePress](https://github.com/Ziems/tracepress) | Agregación con LLM en lotes o en vivo, incluidas sesiones de Claude y Codex | El consejo recibido y el resultado del parche. No afirmar que es exclusivamente local o individual |
| [Devin Coach](https://docs.devin.ai/enterprise/features/devin-coach) | Sugerencias al escribir y analítica de adopción | Recuperar una convención específica del repo con el prompt del usuario intacto |
| [Trail-code](https://trailhq.com/trail-code) | Memoria compartida en Git, aprendizaje entre agentes y advertencias sobre decisiones del equipo | Es la objeción más cercana. Mostrar origen, comparación pareada, prueba de negocio y caducidad |

**Respuesta corta.** “La memoria compartida ya existe. Lo que te propongo medir es si una regla de tu equipo cambia el resultado de la próxima tarea. Acá podés abrir la experiencia de origen, ver qué recibió el agente y repetir la prueba.”

## Condiciones para subir al escenario

1. **Primera media hora.** Confirmar copia completa de Serrano, ejecutor del equipo, rama real del board y par reproducible. Revisar si una regla pertinente tiene evidencia anterior al ticket. Si falta, preparar dos ejercicios identificados como tales o elegir otra regla con pruebas existentes. Una regla escrita a mano sirve para probar el mecanismo de entrega. Etiquetarla como manual y quitar del pitch cualquier atribución automática.
2. **Comparación.** Registrar en un manifiesto local commit, modelo y versión, parámetros, hash del prompt, versión e IDs de consejos, rama, sesión, evaluación y estado real de entrega. El identificador de sesión del upload es externo. Revisar que corresponda a una única sesión del experimento. El viewer busca por ID externo y toma la primera razón del log, insuficiente para distinguir varios prompts. Para una sola regla curada, describir el experimento como ablación de esa regla. Para evaluar todo el sistema dejar actuar al selector normal.
3. **Métrica en pantalla.** Mostrar primero tareas con parche correcto y todas las pruebas de aceptación sobre el total iniciado. Incluir timeout y cero cambios en el denominador. Después, correcciones humanas y sesiones por feature. Con un único prompt automático por lado, ambos pueden tener cero correcciones por construcción. En ese caso contar `Read`, `Glob` y `Grep` anteriores a la primera edición exitosa reconocida del agente principal, desde `claude.transcript`, una vez por llamada. Si edita por Bash o no edita, marcar dato no disponible. Es un indicador de exploración que también puede incluir verificaciones útiles. No equiparar herramientas, turnos del modelo y mensajes humanos.
4. **Repetición.** Si hay tiempo, tres pares alternando orden con sesiones limpias y el mismo límite. Mostrar los resultados de todos, con el par de demostración elegido de antemano. Con un par, hablar de un caso. El resumen existente excluye corridas sin parche de algunas medianas. Identificar el denominador. Si el consejo no llegó, mantener la corrida en el total y señalar la incidencia.
5. **Ensayo y recuperación.** Congelar una captura local sanitizada de ambos lados, el veredicto y la evidencia. Rotular “En vivo”, “Replay 16×” o “Simulación de cambio de política”. Si se corta la red o vence el hook, pasar al replay sin esperar al modelo. No proyectar payloads crudos, prompts privados, nombres de máquinas ni variables de entorno. Solo datos de laboratorio en el entorno HTTP descrito por el equipo.
6. **Entrega técnica posterior.** Branch y PR contra main, sin cambios al VPS. Cambios de comportamiento de hooks en PR propio. Cubrir timeout, consejo vacío, UTF-8, IDs, sesiones simultáneas y recibo anterior en `internal/advise/advise_test.go`, `cmd/thought/hook_test.go`, `server/src/advise/advise.logic.spec.ts` y `server/test/analysis.e2e-spec.ts`. HOME temporal, tests con proveedores simulados, catálogo en `docs/testing.md` y contrato en `docs/advise-api.md`. No hace falta migración para el prototipo local.

## Recomendación final

**Construir 1 + 2. Sumar 3 únicamente si el circuito completo ya pasó dos ensayos.** Son 7–11 horas-persona para el núcleo y 9–15 con caducidad, más el tiempo variable de las corridas. Reservar dos horas de reloj para grabar y ensayar. En paralelo, Claude puede trabajar la terminal con el recibo acordado, Juan Francisco o Joaquín el ejecutor y el checkout, y el otro integrante la evidencia y el player. Nico conduce una sola historia. Si falta el ejecutor, recortar primero la escena 3 y reutilizar un par existente. No mezclar las cifras del carrito con el desempeño de otra tarea.

## Pitch de tres minutos para Nico

*Usar la versión con evidencia revisada. Las indicaciones entre corchetes son de producción. Elegir la frase que corresponda a los resultados reales antes de ensayar.*

**0:00–0:25 · El carrito.** [Cinco granolas, envío gratis, $50.000.]

“Les propongo una cuenta rápida. Tengo un pedido de cincuenta mil pesos y un cupón del diez por ciento. ¿Cuánto me ahorro?” [Pausa. Aplicar MAYOR10.] “Mil quinientos. El descuento me hizo perder el envío gratis. Ahora retiro el pedido y sí, me ahorro cinco mil. ¿Cuántas veces tiene que aprender mi empresa esa misma regla?”

**0:25–0:50 · El problema.** [Abrir la corrección histórica, recortada.]

“Alguien del equipo ya tuvo que explicársela a un agente cuando trabajaba en otra parte del checkout. Quedó acá, entre lecturas, intentos y correcciones. Mañana otro desarrollador abre una sesión limpia. Para que ese conocimiento le sirva, alguien tendría que acordarse de encontrarlo y volver a explicarlo.”

**0:50–1:20 · La intervención.** [Enviar el mismo prompt en dos terminales. Pausar sobre el recibo.]

“Esto es Criteria. Mismo repo, mismo commit, mismo modelo, mismo pedido. Queremos mostrar el ahorro real y actualizarlo si cambia la entrega. A la izquierda el agente arranca solo. A la derecha, antes de abrir el primer archivo, aparece esta regla del equipo. Puedo abrir su origen y ver exactamente qué información recibió. El desarrollador escribió lo mismo en ambos lados.”

**1:20–1:50 · Cómo funciona.** [Mostrar una rama, el intento, el consejo y el adjunto.]

“Capturamos las sesiones de Claude Code y Codex. Las vinculamos por rama a los intentos de resolver una tarea y, cuando existe, a su pull request. Buscamos qué información llegó tarde y en qué otros intentos ya estaba disponible. Al entrar un pedido nuevo, buscamos intentos similares en ese repo. Votan una categoría y recuperamos consejos ya calculados. El análisis pesado pasó antes.” [Si se fijó una regla, agregar “Para aislar su efecto, hoy elegimos solo esta”.]

**1:50–2:20 · La prueba.** [Replay identificado, luego pasar de envío a retiro. Leer el marcador.]

“Grabamos las corridas completas para poder acelerarlas. Ahora decide el checkout original. Comparamos lo que muestra cada parche con dos cotizaciones, con y sin cupón. Estas son las pruebas que los agentes nunca vieron.” [Leer aciertos y total de ambos.] “Con envío esperamos mil quinientos. Con retiro, cinco mil.” [Si empatan, decir “Ambos llegaron. Esta fue la diferencia de trabajo que medimos”, o “En este par no hubo ventaja medible”.]

**2:20–2:42 · El límite.** [Si está lista la idea 3, activar la variante de laboratorio.]

“¿Qué pasa cuando cambia el negocio? En esta variante el envío se calcula antes del descuento. La prueba asociada a esta regla acaba de encontrar un contraejemplo. La retiramos hasta revisarla. Para esta demo escribimos ese control a mano.”

[Sin la idea 3, abrir el adjunto.] “Este es el consejo tal como quedó registrado en la sesión. Podemos cambiar una sola regla y volver a correr la misma prueba. Así decidimos qué merece conservar el equipo.”

**2:42–3:00 · La venta.** [Volver al carrito y al nombre Criteria.]

“Si liderás un equipo de ingeniería, traenos un repo y tres tareas en las que siempre terminás corrigiendo a tus agentes. Probemos cuántas pasan sin que tengas que repetir la explicación. Queremos que la próxima persona empiece con el criterio que tu equipo ya se ganó.”
