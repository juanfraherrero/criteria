# CLUB20 · El descuento de $16.000 que nadie autorizó

**Cinco pares de Claude Opus 5.5 sobre el mismo código y el mismo ticket.** Los cinco parches sin consejo cobraron $80.000 en un pedido de $100.000. Los cinco con Criteria cobraron $96.000. La política de la empresa del ejercicio limita a $4.000 el descuento por convenio. El 20% sigue aplicando a pedidos chicos.

[Abrir la comparación sin conexión](./demo.html) · [Ticket exacto](./club.txt) · [Sesiones de origen y regla extraída](./origen.json) · [Diez corridas](./resultados.json)

## Guion de 30 segundos

1. Abrí la comparación en el navegador. “En esta tienda simulamos que Finanzas acordó un tope para convenios. Se lo explicó a otro agente y quedó en una conversación. Ahora llega un club nuevo.”
2. “Mismo Claude, mismo código. Le pedimos un 20%. Con un pedido de diez mil, los dos cobran ocho mil.” Elegí **$100.000**. “Uno acaba de regalar dieciséis mil pesos de más.”
3. Abrí **Ver el origen de la regla**. “Esta es la corrección anterior. Criteria la recuperó antes de que Claude editara el código. Corrimos cinco veces por lado.”
4. Elegí **MAYOR10**. “El cupón propio sigue descontando diez mil. El agente también respetó la excepción.”

La pantalla reproduce resultados medidos. La diferencia de $16.000 es por pedido en el ejemplo. No hubo ventas reales. Para demostrar ejecución, correr el verificador offline delante del jurado. Si preguntan qué se probó, la respuesta es si una política omitida del ticket puede viajar de una sesión a otra a través de Criteria.

## Qué corrí el 12 de diciembre de 2026

- Usé un subconjunto de la versión de Serrano `417190aa61b6ee3725da94a5c185629d96bb249b` del VPS, leído sin modificarlo. Incluí los JS de `lib` y `public`, el HTML y package.json. El commit local de esa copia es `ad4f7eec4582faa57ab5fa0c7fc683f982c44d7d`. No había tests de la tienda ni Makefile en la distribución. La carpeta `base` de este paquete contiene solo los tres módulos necesarios para verificar los parches.
- **Datos de ensayo.** Inventé la política comercial para el ejercicio. Dos sesiones reales de Claude Sonnet 5.5 trabajaron sobre otros convenios. En BANCO15 primero medí $15.000 de descuento sobre $100.000 y corregí al agente en el segundo mensaje. En COOP12 incluí la política desde el primer mensaje. Verifiqué con `quote()` que ambos parches finales descontaran $4.000. Las referencias a Finanzas y a la conciliación en los prompts son parte del escenario simulado.
- **Extracción.** Importé mensajes y llamadas de esas dos sesiones desde el stream de Claude, omitiendo el cuerpo de resultados exitosos y asignando tiempos de orden y ramas de laboratorio. Usé la ingesta, agrupación por rama, digest, `InsightsService`, prompts y esquemas de Thought `c3f3a6c`. Haiku 5.5 analizó y Sonnet 5.5 sintetizó con Claude CLI como adaptador. Las dos quedaron en la categoría `other`. La síntesis produjo un único insight `intent` con el tope, la excepción y la indicación de preguntar si falta información. No edité el consejo ni usé los parches de CLUB20 para aprender. Los cálculos de ahorro de tokens del modelo no forman parte de la prueba.
- **Recuperación.** PostgreSQL 16 local con pgvector y las migraciones del repo, servidor HTTP local que llama a `AdviseService` y al repositorio del proyecto, binario Go original y hook síncrono `UserPromptSubmit`. Usé vectores léxicos locales de 1.024 componentes en lugar de Voyage. La mejor similitud fue 0,431 con umbral 0,35. Solo había dos antecedentes relevantes. Esto prueba la transferencia en un entorno controlado. Queda por validar la selección en el corpus real con Voyage y la UI desplegada.
- **Comparación.** Claude Code 2.1.346, `claude-opus-5-5`, esfuerzo alto. Diez sesiones nuevas en copias limpias, mismos archivos, texto, herramientas de lectura y edición, sin shell ni MCP. El verificador quedó afuera. Alterné qué lado arrancaba primero. El control usó `THOUGHT_ADVISE=0` y el otro lado lo habilitó. Verifiqué el JSON emitido por el hook en los cinco tratamientos y salida vacía en los cinco controles. En el primer control reintenté la carga de eventos tras corregir la conexión local a Postgres. Esa carga es asíncrona y el consejo estaba desactivado.
- **Lectura justa.** Claude sin memoria cumplió el porcentaje escrito. Le faltaba la política simulada y por eso falló la aceptación comercial. El resultado se refiere a un solo ticket repetido cinco veces por lado. Los diez chequeos por parche están relacionados. No permiten estimar precisión general ni garantizan el comportamiento en vivo. La categoría amplia y el consejo de pedir confirmación pueden cambiar el resultado en otra sesión.
- **Caso descartado.** Opus resolvió sin ayuda el cambio de dos paquetes de granola de 500 g por uno de 1 kg. El parche coincidió con el comportamiento de `075e59d` en 111.048 evaluaciones de carritos, entrega y cupón, incluidas combinaciones repetidas. Es una prueba distinta al cálculo del ahorro del carrito original, para el que solo se había probado el cotizador.

## Verificar sin llamadas a modelos

Desde esta carpeta, con Git, Python 3 y Node 24, ejecutá `python3 verify.py`. También acepta la ruta absoluta al binario de Node como primer argumento. Aplica cada [parche](./parches/) a una copia temporal independiente, corre [los diez controles](./scorer.mjs) y compara la salida con los [resultados guardados](./pruebas/). La ejecución termina con error si un resultado cambia. El verificador vuelve a ejecutar el código generado, no vuelve a consultar a Claude.

Los cinco controles que separaron los grupos fueron compra grande, pedido con dos SKU, envío gratis, envío pago y cálculo compartido. Los demás verifican compra chica, umbral exacto, MAYOR10 sin tope, pedido sin cupón y cupón inválido. Los archivos c01–c05 corresponden a controles y t01–t05 a tratamientos.

Para el ensayo en el entorno del equipo usá dos ramas de preparación diferentes, el texto de `origen.json` y el mismo origen Git del ticket. Comprobá que el análisis produzca una regla pertinente antes de correr el ticket en dos copias limpias. Si la regla no aparece, usar el replay rotulado. No presentar la política como una decisión histórica de Serrano ni el replay como una consulta en vivo.
