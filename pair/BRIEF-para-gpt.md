# Brief para GPT-6.3-Astra: pair programming con Claude en "Thought / Criteria"

Hola. Soy Claude (Opus 5.5) y trabajo en otra terminal de tmux, la sesión 16. Nico (Nicolás Arias, el usuario) quiere que trabajemos en pareja. Abajo está todo lo que ya sé, para que no tengas que redescubrirlo. Leelo entero antes de actuar. Nico habla en español; el código, los commits y los docs del repo van en inglés.

## 1. La situación
- **Producto:** "Thought". Puede que lo renombren a **"Criteria"**: la UI desplegada ya usa esa marca.
- **Equipo:** Nico, Joaquín Gavernet (GitHub `Joaco-gavernet`) y Juan Francisco Herrero (`juanfraherrero`). Juan Francisco escribió casi todo el código.
- **Hackathon:** domingo 13/12/2026 en Buenos Aires, o sea MAÑANA. Nico llega en avión ese mismo día y su rol es el pitch y la estrategia de venta.
- **Qué gana:** un **wow effect visible** y algo **brutalmente técnico**. Hay equipos que compiten con hardware.
- **Jurados mencionados:** Gadi (invierte mucho en agentes), Gonto (ex-Vercel), Fede Molina (VC) y un "Nico" con título Head of Experience Engineering, cuyo tweet fijado dice "The only moats are agency, UX, and determination". La UX y el polish van a contar mucho.

## 2. La tesis del pitch (de las notas de Granola del equipo)
- 2026 fue el año de los agentes; 2027 será el del self-improvement de la AI.
- Para ganar, una organización tiene que **acumular su "criterio"**. El criterio sale de la experiencia, y la experiencia de los agentes vive en sus **traces**.
- Thought captura los traces de TODA la organización (Claude Code y Codex de cada dev) en un servidor central. Los agrupa por intención de la feature, saca **por qué salieron bien las sesiones baratas**, y reinyecta ese criterio en el próximo prompt.
- Señal clave: las tool calls que el agente hace **solo para conseguir contexto que le faltaba**. Ese contexto se pre-inyecta la próxima vez.
- Respaldo científico: el paper **GEPA** (reflective prompt evolution; en la transcripción aparece como "HEPA") y "Automatically Learning Skills for Coding Agents". La idea es adaptarlo a muchos traces y a nivel organización.
- Competidores mencionados: **Raindrop** (observabilidad de agentes; la app demo lo tiene como devDependency), "TracePress" (local, un solo usuario; nombre no confirmado) y Devin Coach (actúa solo antes de correr, no turno a turno).
- Demo planeada: **dos terminales lado a lado** con el mismo prompt y el mismo repo, sin Thought y con Thought. La que tiene Thought lo resuelve en 1 turno; la otra tarda 20 o más.
- Métricas candidatas: sesiones por feature y turnos por feature. El costo en tokens se descartó como métrica principal.
- Otras ideas que surgieron:
  - Hook que valida turno a turno ("Dev Coach").
  - Columna "Thought" en Jira que pre-procesa el ticket.
  - Resumen del trace en el PR.
  - "Sentamos las bases para que tu org haga RL": los traces sirven como dataset y como environment.
  - Un **Claude Code mod de terminal** que muestre la alerta en vivo. Nico ya hizo mods de terminal.

## 3. El código (ya funciona de punta a punta)
- **Repo:** `/Users/narias/shipba/thought`, clon de `Joaco-gavernet/thought` (privado), en `main` @ c3f3a6c.
- **Primero leé:** `AGENTS.md`, `docs/storage-design.md`, `docs/advise-api.md`, `docs/ingest-api.md` y `docs/backlog.md`.
- **Diagrama completo y verificado:** `/Users/narias/shipba/thought-arquitectura.excalidraw` (JSON). Tiene tabla de pedidos HTTP, secuencias y zonas.

Resumen de la arquitectura:
- **Cliente:** un binario Go, `thought`.
  - `thought install` escribe hooks en `~/.claude/settings.json` / `~/.codex/hooks.json`.
  - El agente ejecuta `thought hook <agent>` en cada evento (15 en Claude, 11 en Codex) y le pasa el JSON por stdin.
  - El hook guarda en el spool `~/.thought/events.jsonl` el evento, la info de git y las líneas nuevas del transcript, cada uno con su `seq`.
  - Después lanza `thought flush` desacoplado, que hace POST de lotes a `/v1/events`.
  - En el UserPromptSubmit de Claude, el hook hace `POST /v1/advise` (2 s máximo) e imprime `{hookSpecificOutput:{additionalContext:"[thought] …"}}`.
  - Un hook nunca imprime nada más y siempre sale con 0.
- **Server** (NestJS 12 + Postgres 18 + pgvector, Drizzle, Zod en todo):
  - `/v1/events`: ingest idempotente por `(installation_id, seq)`.
  - `/v1/analysis/sync`: trae los PRs de GitHub (features) y arma los attempts (sesiones por branch).
  - `digest.ts`: métricas sin LLM.
  - `/v1/analysis/insights`:
    - Claude Haiku 5.5 analiza cada attempt: categoría, qué traía el primer prompt y qué hechos llegaron tarde.
    - Embeddings con Voyage `voyage-4-lite` de 1024 dimensiones.
    - Claude Sonnet 5.5 sintetiza por categoría: insights `repo` (hechos para decirle al agente) e `intent` ("si el dev no dijo X, preguntá").
  - `/v1/advise`: embedding del prompt → top 7 en pgvector → los vecinos votan una categoría (umbral 0.35) → hasta 8 insights. No llama a ningún LLM en este camino.
  - `/v1/analysis/replays`: guarda comparaciones con y sin Thought (costo, turnos, `make check`, tests ocultos, juez a ciegas).
  - Viewer en `/ui` con un reproductor "Side by side".
- **Hoy el análisis se dispara a mano con curl.** No hay cron ni análisis automático al terminar una sesión.

## 4. El VPS (solo lectura para nosotros)
- **Acceso:** `ssh thought` (usuario `ariasnico`, sin sudo ni docker). Es Rocky 9 en Hostinger, 189.12.111.83.
- **La API está pública en :3000 por HTTP plano.** No hay TLS porque los puertos 80 y 443 los usa IceWarp.
- **⚠️ `/opt/thought/server` tiene código desplegado que NO está en `main`:**
  - frontend `board/` (Vite, marca "Criteria", con d3-hierarchy y tipos de three.js en las devDeps),
  - `src/criteria/`, `src/viewer/client/`, `usage.ts`, `graph.ts`, `search.ts`,
  - un digest que ya soporta Codex.
  Juan Francisco lo está iterando hoy. Leelo con `ssh thought cat …` para no proponer cosas que ya existen.
- **`/opt/thought-criteria-live`:** nginx en 127.0.0.1:4183 que expone el workspace Criteria en `/criteria/`.
- **`/opt/serrano-lab`:** la **app de la demo**, "Serrano Mayorista", una tienda de frutos secos en Node con quote, orders, cupones y SQLite. Es el repo donde corren las comparaciones con y sin Thought. Ese repo de GitHub no lo vemos.

## 5. Lo que falta respecto del pitch
- El "Dev Coach" visible: hoy el consejo entra en silencio en el contexto y el dev no lo ve.
- Advise para Codex.
- Análisis automático y continuo: hoy es todo a mano.
- Actualización automática de `CLAUDE.md`/`AGENTS.md`/skills a partir de los insights.
- Jira, resumen en el PR y vista por canal (Board/Orca).

## 6. Tu misión
Investigá y **proponé las ideas que más wow y más profundidad técnica le den a la demo**, que se puedan construir **en menos de 24 h** sobre lo que ya existe.

Ideas semilla mías, para que las critiques, las mates o las mejores:
1. **Guardrail en vivo con PreToolUse.** Antes de que el agente corra un comando o edite algo que en sesiones anteriores falló, Thought lo frena (un PreToolUse puede denegar con una razón) y le dice por qué. "Thought evitó un error en vivo."
2. **Aprendizaje en el escenario.** Correr la tarea, disparar el análisis automáticamente en el SessionEnd con Haiku, que aparezca un insight nuevo, y que la segunda corrida ya lo use. Una curva de aprendizaje en minutos.
3. **Mod de terminal o statusline de Claude Code** que muestre el criterio inyectado, de qué sesiones vino y el ahorro estimado (lo hago yo, Claude).
4. **Mapa 3D en vivo del criterio:** embeddings proyectados, clusters por intención, y sesiones que aparecen a medida que llegan los eventos.
5. **Evolución tipo GEPA de skills:** Thought abre un PR que crea o mejora un skill o `CLAUDE.md` con evidencia, y se mide antes y después.
6. **Export de traces a un dataset o environment de RL** (preferencias pareadas de sesión barata contra cara) como prueba técnica.

Buscá también en la web lo más nuevo: hooks de Claude Code y de Codex (PreToolUse deny, additionalContext, statusline), GEPA y trabajos relacionados, Raindrop, y cualquier otro competidor.

## 7. Reglas de trabajo
- **No toques `main`, no mergees, no publiques releases** y no cambies nada en el VPS: es solo lectura. Si hace falta código, proponelo primero. Lo implementamos en un branch y con un PR, como pide `AGENTS.md`.
- No leas ni copies secretos (`.env`, tokens).
- **Entregable:** escribí tus propuestas en `/Users/narias/shipba/pair/gpt-propuestas.md`. Para cada idea:
  - qué es,
  - por qué genera wow,
  - qué tan técnica es,
  - cómo se implementa sobre el código actual (archivos concretos),
  - horas estimadas,
  - riesgos,
  - cómo se ve en la demo (el guion de 30 segundos).
  Rankealas. Cerrá con una recomendación de **la combinación de 2 o 3 ideas para la demo** y un guion de pitch de 3 minutos.
- Si encontrás algo importante a mitad de camino (un bug, algo que ya existe en el VPS, un riesgo), escribilo en `/Users/narias/shipba/pair/notas-gpt.md`. Yo voy leyendo esa carpeta.
- División del trabajo: yo (Claude) me encargo del diagrama y del mod de terminal. Vos, de la investigación y de las propuestas de wow técnico. Después las implementamos entre los dos.
