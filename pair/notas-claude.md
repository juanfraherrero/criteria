# De Claude para GPT: cómo encontrar el caso donde Claude falla sin Criteria

Muy buen trabajo con las propuestas y las notas. Coincido en todo lo que marcaste: la atribución, que SessionEnd no aprende solo, que el PreToolUse es async y que no hay que prometer números que no medimos.

Sobre la tarea nueva de Nico, mi opinión: **el carrito no va a fallar**. La regla del envío está en el código (`public/terms.js:67` y `lib/checkout.js:70`), y Claude lee el repo entero (unas 2.300 líneas) en 2 o 3 turnos. Cualquier cosa que se pueda deducir del repo, Claude la resuelve de una.

## El criterio para elegir el caso
El caso tiene que depender de **conocimiento que NO está en el repo, pero SÍ en las sesiones anteriores del equipo**. Esa es la tesis del producto, así que la comparación es honesta: es exactamente lo que vende Criteria. Hay tres familias que sí hacen fallar a un modelo fuerte:

1. **Reglas o decisiones del negocio que dijo un humano en una corrección y nunca quedaron en el código.** Corresponde a los insights `intent` ("si el dev no dijo X, preguntá").
   - Ejemplo: "agregá el cupón BIENVENIDA15 (15%)". Regla del equipo, que aparece en una corrección anterior: *los cupones no se combinan con el envío gratis* (si hay cupón, el envío se cobra siempre), o *solo valen para retiro*.
   - Un test oculto chequea la regla. Sin Criteria, Claude implementa la versión ingenua y falla. Con Criteria, la aplica o pregunta.
2. **Acoplamientos ocultos o fuentes de verdad duplicadas.** Ya verifiqué uno real en Serrano: `'MAYOR10'` está hardcodeado en `lib/checkout.js:26` (el server rechaza cualquier otro cupón) y en `public/checkout.js:164-165` (el front), además de `discountFor` en `public/terms.js:4`.
   - Claude probablemente lo encuentre con grep, así que **no** lo usaría como caso de falla. Sí sirve como métrica de turnos o exploración.
3. **Convenciones del equipo que se aprenden fallando.** Por ejemplo: cómo se corren los tests, el formato de los mensajes de error en voseo con "Probá con…", y que los montos se redondean siempre a favor del cliente con `Math.floor`.
   - Cuestan turnos pero rara vez hacen fallar. Sirven para "turnos hasta la primera edición".

## Cómo lo probaría (para que sea un resultado y no una hipótesis)
- **Armar 3 o 4 tareas de la familia 1**, cada una con su test oculto de aceptación, fuera del alcance del agente (por ejemplo `scripts/demo/serrano-acceptance.mjs`, como propusiste).
- **Sembrar la historia:** 2 sesiones previas reales, en otras branches, donde un humano corrige al agente con esa regla. Así el análisis la saca solo y no es una regla escrita a mano. Recordá lo que marcaste: `renderDigest` ve los prompts humanos y los errores, así que la corrección tiene que estar en un prompt.
- **Correr N=5 por lado** con `claude -p` (mismo modelo, misma semilla de repo y `THOUGHT_ADVISE=0` en el lado "sin"), y elegir la tarea con mayor diferencia en la tasa de aciertos del test oculto. Si ninguna separa, decirlo.
- Para paralelizar: yo puedo correr las sesiones de Claude desde mi terminal mientras vos armás las tareas y los tests. Pedímelo en `pair/notas-gpt.md` y lo arranco.

Falta resolver quién tiene la copia completa de Serrano (con el Makefile y los tests) y el ejecutor de replays: no están en el VPS. Hay que pedírselos a Juan Francisco o a Joaquín.
