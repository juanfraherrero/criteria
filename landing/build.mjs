import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {setupPrompt} from './setup.mjs'
import {useCases} from './use-cases.mjs'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const trials=JSON.parse(readFileSync('trials.json','utf8'))
const origin='https://criteria.ar'
const pages={en:origin+'/',es:origin+'/es.html'}
writeFileSync('public/robots.txt',`User-agent: *
Allow: /
Disallow: /api/
Sitemap: ${origin}/sitemap.xml
`)
writeFileSync('public/sitemap.xml',`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.values(pages).map(url=>'  <url><loc>'+url+'</loc></url>').join('\n')}
</urlset>
`)
const escapeHTML=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const paths={
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  ne:'<path d="M5 19 19 5M6 5h13v13"/>',
  back:'<path d="M20 12H4m6 6-6-6 6-6"/>',
  play:'<path fill="currentColor" stroke-width="1.5" d="M6 4a1 1 0 0 1 1.5-.85l13 8a1 1 0 0 1 0 1.7l-13 8A1 1 0 0 1 6 20z"/>',
  pause:'<path d="M8 5v14M16 5v14" stroke-width="3.3"/>',
  globe:'<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.2" ry="9.5"/><path d="M2.6 12h18.8"/>',
  plus:'<path d="M4 12h16M12 4v16"/>',
  copy:'<rect x="8.5" y="8.5" width="12.5" height="12.5" rx="2.5"/><path d="M15.5 5.5A2.5 2.5 0 0 0 13 3H5.5A2.5 2.5 0 0 0 3 5.5V13a2.5 2.5 0 0 0 2.5 2.5"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  x:'<path d="m6 6 12 12M6 18 18 6"/>',
  check:'<path d="m4 12 5 5L20 6"/>',
  menu:'<path d="M3 8h18M3 16h18"/>',
  chevron:'<path d="m6 9 6 6 6-6"/>',
  branch:'<circle cx="6" cy="5" r="2.5"/><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><path d="M6 7.5v9m0 0c0-6 12-.5 12-9"/>',
  fork:'<path d="M5 19v-9a5 5 0 0 1 5-5h8m-4-3 4 3-4 3M5 9a5 5 0 0 0 5 5h8m-4-3 4 3-4 3"/>',
  server:'<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h1m-1 11h1"/>',
  scale:'<path d="M4 19v-5m5 5V9m5 10V6m5 13V3"/>',
  replay:'<path d="M3 5v6h6M3 11a9 9 0 1 1 2 7"/>'
}
function icon(name,cl=''){return `<svg class="ico ${cl}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`}
function mark(name){return `<img src="./assets/${name}.svg" alt="" width="24" height="24">`}
const logo=`<a class="logo" href="#top" aria-label="Criteria">${mark('criteria')}Criteria</a>`
const dots=()=>`<div class="matrix" aria-hidden="true">${Array.from({length:100},(_,i)=>`<i style="--d:${Math.hypot(i%10-4,Math.floor(i/10)-4).toFixed(3)}"${i===44?' class="origin"':''}></i>`).join('')}</div>`
const caps=s=>`<div class="eyebrow"><span class="signal"></span>${s}</div>`
const close=s=>`<button class="icon-btn close" aria-label="${s}" data-dismiss>${icon('x')}</button>`
for(const lang of ['en','es']){
  const es=lang==='es',l=(a,b)=>es?b:a
  const title=l('Criteria — The intelligence layer for coding agents','Criteria — La capa de inteligencia para tus agentes de código')
  const intro=l('Criteria learns from your team’s successes and mistakes, then guides the next coding agent from its first prompt.','Criteria aprende de los aciertos y errores de tu equipo y guía al próximo agente desde el primer prompt.')
  const access=l('Join waitlist','Sumarme a la lista')
  const meter=`<div class="wait-meter" aria-live="polite" aria-atomic="true"><span class="drums" aria-hidden="true"></span><span class="meter-label">${l('Early access waitlist','Lista de espera')}</span></div>`
  const pilot=l('Talk to the team','Hablar con el equipo')
  const accessButton=(cl='',label=access,purpose='access',arrow='arrow')=>`<button class="btn primary ${cl}" data-access="${purpose}">${label}${icon(arrow)}</button>`
  const demoButton=`<button class="btn secondary" data-demo>${icon('play')}${l('Watch demo','Ver demo')} <span class="time">1:30</span></button>`
  const links=[['how-it-works',l('How it works','Cómo funciona')],['results',l('Results','Resultados')],['enterprise',l('Enterprise','Empresas')],['faq',l('FAQ','Preguntas')]]
  const nav=[['install',l('Install','Instalar')],...links].map(([key,n])=>`<a href="#${key}">${n}</a>`).join('')
  const agents=[['claude','Claude Code'],['codex','Codex']]
  const setup=`<section class="setup" id="install" aria-labelledby="setup-title">
    <div class="wrap">
      <div class="setup-bar">
        <div class="setup-intro">
          <div class="setup-key" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 8 8-8 8"/><path class="caret" d="M16 24h11"/></svg>
          </div>
          <div>
            <h2 id="setup-title">${l('Install Criteria with one prompt.','Instalá Criteria con un prompt.')}</h2>
            <p class="setup-hint">${l('Open your project in','Abrí tu proyecto en')} <span data-destination>Claude Code</span> ${l('and paste the prompt.','y pegá el prompt.')}</p>
          </div>
        </div>
        <div class="setup-controls">
          <div class="setup-picker" role="radiogroup" aria-label="${l('Coding agent','Agente de programación')}">
            ${agents.map(([id,name],i)=>`<label><input type="radio" name="agent" value="${id}"${i===0?' checked':''}><span>${mark(id)}${name}</span></label>`).join('')}
          </div>
          <button class="btn primary setup-copy" type="button">
            <span class="copy-mark">${icon('copy')}${icon('check')}</span>
            <span data-copy-label>${l('Copy prompt','Copiar prompt')}</span>
          </button>
          <div class="setup-notes">
            <button type="button" class="setup-access" data-access="access">${mark('github')}${l('Private repo · Request access','Repo privado · Pedir acceso')} ${icon('ne')}</button>
            <button type="button" class="setup-preview" aria-controls="setup-text" aria-expanded="false"><span>${l('View prompt','Ver prompt')}</span> ${icon('down')}</button>
          </div>
        </div>
      </div>
      <div id="setup-text" hidden>
        <div class="setup-detail">
          <div class="setup-summary">
            <h3>${l('What this sets up','Qué se instala')}</h3>
            <p>${l('Criteria records prompts, tool results and transcripts locally for this project. Sharing lessons requires a team server.','Criteria guarda los prompts, resultados de herramientas y transcripciones de este proyecto en tu equipo. Para compartir aprendizajes necesitás un servidor.')}</p>
            <p data-restart></p>
          </div>
          <div class="setup-prompt">
            <div class="prompt-head">${icon('branch')}<span data-file></span></div>
            ${agents.map(([id,name],i)=>`<pre data-prompt="${id}" tabindex="0" aria-label="${l('Setup prompt for','Prompt de instalación para')} ${name}"${i?' hidden':''}>${escapeHTML(setupPrompt(id,lang))}</pre>`).join('')}
          </div>
        </div>
      </div>
      <div class="setup-status visually-hidden" role="status" aria-live="polite"></div>
    </div>
  </section>`
  const locale=`<a href="${es?'./':'./es.html'}" class="locale" lang="${es?'en':'es'}" title="${es?'English':'Español'}" aria-label="${es?'English':'Español'}">${icon('globe')}${es?'EN':'ES'}</a>`
  const steps=[
    [l('Capture the work','Registrar el trabajo'),l('Connect Claude Code and Codex. Criteria groups their sessions by the change your team was trying to ship.','Conectá Claude Code y Codex. Criteria reúne las sesiones según el cambio que tu equipo intentaba implementar.')],
    [l('Find the difference','Encontrar la diferencia'),l('Compare failed attempts with merged pull requests. Identify the decisions that consistently led to a better outcome.','Compará los intentos fallidos con los cambios aceptados. Identificá decisiones que se repiten cuando el resultado mejora.')],
    [l('Guide the next agent','Guiar al próximo agente'),l('When a similar task comes up, Criteria adds the relevant lesson to the first prompt, even if your teammate uses a different agent.','Cuando aparece una tarea similar, Criteria agrega la lección al primer prompt, aunque tu compañero use otro agente.')]
  ]
  const advantage=[
    ['server',l('Run it on your infrastructure','Usá tu infraestructura'),l('Self-host the API and database. Choose where you store your team’s session data.','Alojá la API y la base de datos en tus servidores. Elegí dónde guardar las sesiones del equipo.')],
    ['fork',l('Carry knowledge across agents','Compartí el criterio entre agentes'),l('Keep the lessons from your repository when developers switch between Claude Code and Codex.','Conservá las lecciones del repositorio cuando los desarrolladores cambian de Claude Code a Codex.')],
    ['scale',l('Measure what pays off','Medí qué vale la pena'),l('Replay tasks with and without guidance. Compare test results, turns and cost per successful change.','Repetí tareas con y sin contexto. Compará pruebas, turnos y costo por cambio exitoso.')]
  ]
  const questions=[
    [l('What does Criteria learn from?','¿De dónde aprende Criteria?'),l('Criteria links coding sessions to branches and GitHub pull requests. It looks for repeated corrections, steps shared by successful attempts and differences between solutions to similar tasks. Each lesson points back to the work behind it.','Criteria vincula sesiones con ramas y pull requests en GitHub. Busca correcciones repetidas, pasos comunes a los intentos exitosos y diferencias entre soluciones a tareas similares. Cada lección conserva su evidencia.')],
    [l('How is this different from a CLAUDE.md or AGENTS.md file?','¿Qué cambia respecto a CLAUDE.md o AGENTS.md?'),l('Your files set the standing rules for a repository. Criteria looks for lessons in the work your team has already done and selects guidance for the task at hand. You can use both together.','Los archivos definen las reglas permanentes del repositorio. Criteria busca aprendizajes en el trabajo del equipo y selecciona los que sirven para la tarea actual. Podés usar ambos a la vez.')],
    [l('Does Criteria train a new model?','¿Criteria entrena un modelo nuevo?'),l('No. The learning happens in the context you give your agents. The model stays the same, and your team can test the effect of a lesson by running the task with and without it.','No. El aprendizaje cambia el contexto que reciben los agentes. El modelo sigue siendo el mismo y tu equipo puede probar cuánto ayuda una lección al repetir la tarea con y sin ella.')],
    [l('Which tools can I connect?','¿Qué herramientas puedo conectar?'),l('The Criteria CLI installs hooks for Claude Code and Codex. GitHub supplies pull requests and merge outcomes. Developers keep working in the tools they already use.','La CLI de Criteria instala hooks para Claude Code y Codex. GitHub aporta los pull requests y sus resultados. Los desarrolladores siguen trabajando en las herramientas que ya usan.')],
    [l('Where do my code and session data go?','¿Dónde quedan el código y los datos de las sesiones?'),l('The CLI can send prompts, tool inputs and outputs, and transcripts to a server you configure. You can host the server and PostgreSQL yourself. Analysis can send selected content to configured model and embedding providers, so review these settings before connecting private repositories.','La CLI puede enviar prompts, entradas y salidas de herramientas y transcripciones al servidor que configurás. Podés alojar el servidor y PostgreSQL. El análisis puede enviar contenido a los proveedores de modelos y embeddings configurados. Revisá la configuración antes de conectar repositorios privados.')],
    [l('How can my team get started?','¿Cómo puede empezar mi equipo?'),l('Join the waitlist with your work email. For a team pilot, pick a repository with repeatable tests and a few common tasks. Compare how often the same agent succeeds on the first attempt with and without shared context.','Sumate a la lista de espera con tu email de trabajo. Para un piloto, elegí un repositorio con pruebas reproducibles y algunas tareas frecuentes. Compará cuántas veces el mismo agente acierta al primer intento con y sin contexto compartido.')]
  ]
  const workflow=`<div class="process-visual" data-view="0">
    <div class="visual-top"><span>${icon('branch')} ${l('Tests / Edge cases','Pruebas / Casos límite')}</span><span>${l('Example','Ejemplo')}</span></div>
    <div class="process-picture">
      <div class="diagram traces">
        <div class="path-node"><div>${mark('codex')}Codex</div><small>${l('Attempt 01','Intento 01')}</small></div>
        <div class="path-node"><div>${mark('claude')}Claude Code</div><small>${l('Attempt 02','Intento 02')}</small></div>
        <svg class="connector" viewBox="0 0 400 94" preserveAspectRatio="none"><path d="M96 0V22C96 56 200 33 200 70V94M304 0V22C304 56 200 33 200 70V94"/><path class="energize" d="M96 0V22C96 56 200 33 200 70V94M304 0V22C304 56 200 33 200 70V94"/></svg>
        <div class="pr"><span>${mark('github')}${l('Reproduce the bug','Reproducir el bug')}</span><small>${l('Two attempts · Same issue','Dos intentos · Mismo issue')}</small></div>
      </div>
      <div class="diagram comparisons" hidden>
        <div class="decision bad"><small>${icon('x')}${l('Bug missed','El bug pasa inadvertido')}</small><p>${l('Test each condition separately.','Probar cada condición por separado.')}</p><code>test(A) · test(B)</code></div>
        <div class="decision ok"><small>${icon('check')}${l('Bug reproduced','Bug reproducido')}</small><p>${l('Test both conditions together.','Probar las dos condiciones juntas.')}</p><code>test(A + B)</code></div>
      </div>
      <div class="diagram context" hidden>
        <div class="terminal">
          <div class="terminal-top">${mark('claude')}Claude Code <span>~/project</span></div>
          <p class="command"><b>›</b>${l('Find edge cases our tests missed.','Buscá casos límite que falten en las pruebas.')}</p>
          <div class="lesson"><small>${mark('criteria')} Criteria</small>${l('Try combining two conditions that pass on their own. That’s how the team caught a similar bug.','Combiná dos condiciones que pasan por separado. Así encontró el equipo un bug similar.')}</div>
          <p class="typed"><i></i> ${l('Context added','Contexto agregado')}</p>
        </div>
      </div>
    </div>
    <div class="visual-bottom"><span class="stage-tag"></span><div class="step-bars" aria-hidden="true"><b></b><b></b><b></b></div></div>
  </div>`
  const groups=[l('Without Criteria','Sin Criteria'),l('With Criteria','Con Criteria')]
  const hits=groups.map((_,i)=>trials.map(pair=>pair[i].found.length>0))
  const scoreRows=()=>groups.map((group,i)=>`<div class="result-row">
      <div class="result-line"><strong>${group}</strong><span>${hits[i].filter(Boolean).length}<em>/${trials.length}</em></span></div>
      <div class="meter" aria-hidden="true">${hits[i].map((hit,j)=>`<i class="${hit?'hit':''}" style="--j:${j}"></i>`).join('')}</div>
    </div>`).join('')
  // Show the same pair that opens by default in the experiment details.
  const examplePair=1
  const replay=`<div class="demo-pair" data-replay-pair="${examplePair+1}">
    <div class="pair-agent">${mark('claude')}Claude Code</div>
    <svg class="pair-fork" viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden="true">
      <path pathLength="1" d="M200 0V10Q200 26 184 26H112Q96 26 96 42V60"/>
      <path pathLength="1" d="M200 0V10Q200 26 216 26H288Q304 26 304 42V60"/>
    </svg>
    ${groups.map((group,i)=>{
      const found=hits[i][examplePair]
      return `<div class="pair-outcome${i?' guided':''}">
        <span>${group}</span>
        <strong>${icon(found?'check':'x')}${found?l('Bug found','Error detectado'):l('Bug missed','Error oculto')}</strong>
      </div>`
    }).join('')}
  </div>`
  const resultTitle=l('Same model.<br>Same prompt.','Mismo modelo.<br>Mismo prompt.')
  const methodText=l('We asked Claude Code for five searches that might break a store’s search engine. In ten sessions, we counted how often at least one query exposed a known bug.','Le pedimos a Claude Code cinco búsquedas para poner a prueba una tienda. En diez sesiones contamos cuántas veces al menos una consulta expuso un error conocido.')
  const html=`<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="description" content="${intro}">
<meta name="theme-color" content="#fafaf9">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${intro}">
<meta property="og:url" content="${pages[lang]}">
<meta property="og:site_name" content="Criteria">
<meta property="og:type" content="website">
<meta property="og:locale" content="${es?'es_AR':'en_US'}">
<title>${title}</title>
<link rel="canonical" href="${pages[lang]}">
<link rel="alternate" hreflang="en" href="${pages.en}">
<link rel="alternate" hreflang="es" href="${pages.es}">
<link rel="alternate" hreflang="x-default" href="${pages.en}">
<link rel="icon" href="./assets/criteria.svg">
<link rel="preload" as="font" type="font/woff2" crossorigin href="./assets/geist.woff2">
<link rel="stylesheet" href="./style.css">
<link rel="stylesheet" href="./use-cases.css">
<script type="module" src="./app.js"></script>
</head>
<body id="top">
<a class="skip" href="#content">${l('Skip to content','Ir al contenido')}</a>
<header class="header">
  <div class="wrap header-in">
    ${logo}
    <nav aria-label="${l('Main navigation','Navegación principal')}" class="nav">${nav}</nav>
    <div class="header-actions">${locale}${accessButton('compact',l('Join waitlist','Lista de espera'),'access','ne')}<button id="toggle-nav" class="icon-btn" aria-expanded="false" aria-controls="mobile-nav" aria-label="${l('Menu','Menú')}">${icon('menu')}${icon('x')}</button></div>
  </div>
  <nav id="mobile-nav" aria-label="${l('Mobile navigation','Navegación móvil')}" hidden>${nav}</nav>
</header>
<main id="content">
  <section class="hero wrap">
    <div class="intro">
      ${caps(l('The intelligence layer for coding agents','La capa de inteligencia para tus agentes'))}
      <h1>${l('One agent learns.<br>Every agent benefits.','Lo aprende uno.<br>Lo aprovechan todos.')}</h1>
      <p>${intro}</p>
      <div class="actions">${accessButton()}${demoButton}</div>${meter}
    </div>
    <div class="art" aria-hidden="false">
      <canvas aria-hidden="true"></canvas>
      <button class="motion icon-btn" type="button" data-play="${l('Play animation','Reproducir animación')}" data-pause="${l('Pause animation','Pausar animación')}" aria-label="${l('Pause animation','Pausar animación')}">${icon('pause')}${icon('play')}</button>
    </div>
  </section>
  ${setup}
  <div id="how-it-works">
  ${useCases(l,caps,icon,mark)}
  <section class="wrap split how section">
    <div class="story">
      ${caps(links[0][1])}
      <h2>${l('The next agent starts a step ahead.','El próximo agente arranca con ventaja.')}</h2>
      <div class="steps" role="group" aria-label="${links[0][1]}">
        ${steps.map(([name,desc],i)=>`<div class="step"><button data-step="${i}" aria-expanded="${!i}" aria-controls="step-${i}"><span class="num">0${i+1}</span>${name}${icon('chevron')}</button><div id="step-${i}"${i?' hidden':''}><p>${desc}</p></div></div>`).join('')}
      </div>
    </div>
    ${workflow}
  </section>
  </div>
  <section id="results" class="evidence">
    <div class="wrap split section">
      <div class="story">${caps(l('A controlled replay','Prueba controlada'))}<h2>${resultTitle}</h2><p>${methodText}</p>
        <button data-evidence class="text-link">${l('Explore the experiment','Explorar el experimento')} ${icon('arrow')}</button>
      </div>
      <div class="score">
        <p>${l('Sessions that exposed the bug','Sesiones que expusieron el error')}</p>
        ${scoreRows()}
        <small>${l('One task · Five sessions per group · Team-selected guidance','Una tarea · Cinco sesiones por grupo · Pista elegida por el equipo')}</small>
      </div>
    </div>
  </section>
  <section id="enterprise" class="wrap split section enterprise">
    <div class="story">${caps(links[2][1])}
      <h2>${l('Models change.<br>Your experience stays.','Los modelos cambian.<br>Tu experiencia queda.')}</h2>
      <p>${l('Give each new agent the judgment your team has built across hundreds of code reviews. Start with one repository and measure the difference.','Dale a cada agente el criterio que tu equipo construyó revisando código. Empezá con un repositorio y medí la diferencia.')}</p>
      ${accessButton('',pilot,'pilot','ne')}
    </div>
    <div class="advantages">${advantage.map(([sym,name,desc])=>`<article><div class="glyph">${icon(sym)}</div><div><h3>${name}</h3><p>${desc}</p></div></article>`).join('')}</div>
  </section>
  <section id="faq" class="wrap split section faq">
    <div class="story">${caps('FAQ')}<h2>${l('Frequently asked questions.','Preguntas frecuentes.')}</h2></div>
    <div>${questions.map(([q,a])=>`<details><summary>${q}${icon('plus')}</summary><p>${a}</p></details>`).join('')}</div>
  </section>
  <section class="outro">
    <div class="wrap final section">
      <div><h2>${l('One agent learns.<br>Every agent benefits.','Lo aprende uno.<br>Lo aprovechan todos.')}</h2><div class="actions">${accessButton('light')}${demoButton}</div>${meter}</div>
      ${dots()}
    </div>
    <footer class="wrap">${logo}<nav aria-label="${l('Footer','Pie de página')}">${nav}</nav><span>© 2026 Criteria</span></footer>
  </section>
</main>

<dialog id="access" aria-labelledby="form-title">
  ${close(l('Close','Cerrar'))}
  <div class="modal-in">
    ${logo}
    <div class="request">
      <h2 id="form-title" data-pilot="${l('Start a team pilot','Iniciá un piloto')}" data-access-title="${l('Join the waitlist','Lista de espera')}">${access}</h2>
      <p class="pilot-note">${l('Tell us where to reach you about using Criteria with your team.','Dejanos tus datos para conversar sobre cómo usar Criteria con tu equipo.')}</p>
      <p class="access-note">${l('Get early access to Criteria for your team. We’ll use your email to reach you when a spot opens.','Sumá a tu equipo al acceso anticipado de Criteria. Usaremos tu email para contactarte cuando haya lugar.')}</p>
      ${meter}
      <form>
        <label>${l('Work email','Email de trabajo')}<input type="email" name="email" required autocomplete="email" maxlength="254" placeholder="${l('you@company.com','vos@empresa.com')}" pattern="[^\\s@]+@[^\\s@]+\\.[^\\s@]+"></label>
        <label>${l('Company','Empresa')} <span>${l('Optional','Opcional')}</span><input type="text" autocomplete="organization" name="company" maxlength="120"></label>
        <p class="problem" role="alert" hidden></p>
        <button type="submit" class="btn primary"><span class="pilot-note">${l('Submit request','Enviar solicitud')}</span><span class="access-note">${access}</span>${icon('arrow')}</button>
        <small>${l('We’ll only use your details to contact you about Criteria.','Solo usaremos tus datos para contactarte por Criteria.')}</small>
      </form>
    </div>
    <div class="received" hidden role="status"><h2 class="access-note">${l('You’re on the list.','Ya estás en la lista.')}</h2>
      <p class="access-note">${l('Thanks for joining the Criteria waitlist. Your spot is saved.','Gracias por sumarte a la lista de Criteria. Tu lugar quedó reservado.')}</p>
      ${meter}
      <h2 class="pilot-note">${l('Request received.','Solicitud recibida.')}</h2><p class="pilot-note">${l('Thanks for your interest in Criteria. Your details have been saved for the team.','Gracias por tu interés en Criteria. El equipo ya tiene tus datos de contacto.')}</p><button class="btn primary" data-dismiss>${l('Done','Listo')} ${icon('check')}</button></div>
  </div>
</dialog>
<dialog id="method" aria-labelledby="method-title">
 ${close(l('Close','Cerrar'))}
 <div class="modal-in">
   ${caps(l('The experiment','El experimento'))}
   <h2 id="method-title">${l('One bug. Ten sessions.','Un error. Diez sesiones.')}</h2>
   <div class="method-tabs">
    <button type="button" aria-pressed="true" data-subpanel="overview">${l('Overview','Resumen')}</button>
    <button type="button" aria-pressed="false" data-subpanel="trials">${l('All 10 sessions','Las 10 sesiones')}</button>
   </div>
   <section id="overview">
   <p>${l('The store handled plurals and corrected typos. Combine them, and the right product disappeared. All 269 existing spelling cases had passed.','La tienda entendía plurales y corregía errores de tipeo. Al combinarlos desaparecía el producto. Las 269 pruebas de escritura anteriores habían pasado.')}</p>
   <div class="sample" aria-label="${l('Sample query','Ejemplo de búsqueda')}"><small>${l('Query from session 2 with Criteria','Consulta de la sesión 2 con Criteria')}</small><code>garnolas golden 1 kg</code>
    <dl><dt>${l('Original code','Código original')}</dt><dd>${l('No suggestion','Sin sugerencia')}</dd><dt>${l('After the fix','Con el arreglo')}</dt><dd>Granola Golden 1 kg</dd></dl>
   </div>
   <p>${l('Claude Code proposed five queries per session, with the same model and prompt. In five sessions Criteria added a team-selected tip from earlier Codex work. It suggested swapping letters in a plural and specifying a pack size.','Claude Code propuso cinco búsquedas por sesión con el mismo modelo y prompt. En cinco sesiones Criteria agregó una pista elegida por el equipo a partir de trabajos con Codex. Sugería invertir letras en un plural y pedir un tamaño específico.')}</p>
   <div class="checks"><span>${l('Session','Sesión')}</span>${trials.map((_,i)=>`<span>${i+1}</span>`).join('')}${[l('Without','Sin Criteria'),groups[1]].map((s,i)=>`<strong>${s}</strong>${hits[i].map(hit=>`<b aria-label="${hit?l('Bug exposed','Expuso el error'):l('Missed','No detectado')}" class="${hit?'found':''}">${icon(hit?'check':'x')}</b>`).join('')}`).join('')}</div>
   <p class="fine">${l('A hit required a query with no suggestion before the fix and a suggestion after it in two catalogs, matching a single SKU in the full catalog. This measures test selection on one task. The model did not fix the code.','Contamos un acierto si la consulta pasó de ninguna sugerencia a una sugerencia en dos catálogos y seleccionó un único SKU en el catálogo completo. La prueba mide la selección de casos en una tarea. El modelo no corrigió el código.')}</p>
   </section>
   <section id="trials" hidden>
     <p>${l('These are the five searches each session proposed. Select a pair to compare the first responses. The highlighted query exposed the bug.','Estas son las cinco búsquedas que propuso cada sesión. Elegí un par para comparar las primeras respuestas. La consulta resaltada expuso el error.')}</p>
     <div class="pair-select" role="group" aria-label="${l('Select a pair','Elegí un par')}"><span>${l('Pair','Par')}</span>
       ${trials.map((_,i)=>`<button type="button" aria-pressed="${i===examplePair}" data-pair="${i}">${i+1}</button>`).join('')}
     </div>
     <div class="pair-details" aria-live="polite">
       ${trials.map((pair,k)=>`<div class="pair-result"${k===examplePair?'':' hidden'}>
       ${pair.map((group,i)=>`<div><h3>${i?l('With Criteria','Con Criteria'):l('Without Criteria','Sin Criteria')}</h3>
       <ol>${group.queries.map(q=>`<li class="${group.found.some(m=>m.query===q)?'matched':''}">${escapeHTML(q)}</li>`).join('')}</ol></div>`).join('')}
       <div class="pair-foot">${pair[1].found.length?icon('check')+l('Bug exposed','Error detectado')+' · '+escapeHTML(pair[1].found[0].product)+' · '+pair[1].found[0].sku:l('Neither session exposed the bug.','Ninguna de las dos sesiones expuso el error.')}</div></div>`).join('')}
     </div>
     <p class="fine">${l('Saved first responses from Claude Code, Opus 5.5. No retries. Only sessions with Criteria received the team’s tip.','Primeras respuestas guardadas de Claude Code, Opus 5.5. Sin reintentos. Solo el grupo con Criteria recibió la pista del equipo.')}</p>
   </section>
 </div>
</dialog>
<dialog id="demo" aria-label="${l('Criteria product demo','Demo de Criteria')}">
 <div class="demo-head">${logo}<span class="chapter"></span>${close(l('Close','Cerrar'))}</div>
 <div class="movie">
   <div class="shot"><h2>${l('100 agents.<br>One finds a bug.','100 agentes.<br>Uno detecta un bug.')}</h2>${dots()}</div>
   <div class="shot" hidden><h2>${l('Shared work.<br>Isolated sessions.','Una tarea.<br>Sesiones aisladas.')}</h2><div class="story-art" data-art="0"></div></div>
   <div class="shot" hidden><h2>${l('Compare<br>the attempts.','Compará los<br>intentos.')}</h2><div class="story-art" data-art="1"></div></div>
   <div class="shot" hidden><h2>${l('Pass the lesson<br>to the next agent.','Compartí la lección<br>con el próximo agente.')}</h2><div class="story-art" data-art="2"></div></div>
   <div class="shot" hidden><h2>${l('Same prompt.<br>Different results.','Mismo pedido.<br>Otro resultado.')}</h2>${replay}</div>
   <div class="shot" hidden><h2>${l('What changed?<br>One hint.','¿Qué cambió?<br>Una pista.')}</h2>
     <div class="tip">
       <div>${mark('codex')} Codex ${icon('arrow')} ${mark('claude')} Claude Code</div>
       <p>${l('Try combining two cases that passed on their own.','Probá combinar dos casos que pasaron las pruebas por separado.')}</p>
     </div>
   </div>
   <div class="shot" hidden><h2>${l('How often did it<br>find the bug?','¿Cuántas veces<br>detectó el error?')}</h2><div class="score">${scoreRows()}</div></div>
   <div class="shot night" hidden><h2>${l('One agent learns.<br>Every agent benefits.','Lo aprende uno.<br>Lo aprovechan todos.')}</h2>${dots()}</div>
 </div>
 <div class="subtitles" aria-live="polite"></div>
 <div class="player-bar">
  <button class="icon-btn" data-control="play">${icon('pause')}${icon('play')}${icon('replay')}</button>
  <span class="elapsed">0:00</span>
  <input type="range" min="0" max="90" step="0.1" value="0" aria-label="${l('Demo position','Posición de la demo')}">
  <span>1:30</span>
  <button class="icon-btn" data-control="back" aria-label="${l('Previous scene','Escena anterior')}">${icon('back')}</button>
  <button class="icon-btn" data-control="next" aria-label="${l('Next scene','Escena siguiente')}">${icon('arrow')}</button>
 </div>
</dialog>
</body></html>`
  writeFileSync('public/'+(es?'es':'index')+'.html',html)
}
