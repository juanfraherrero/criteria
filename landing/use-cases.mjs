// Each link runs from the layer to a recipient. The first one also carries
// the lesson back down to Criteria before the other agents receive it.
function link(d,branch=false){
  return `<g class="${branch?'case-branch':'case-link'}">
    <path class="case-wire" d="${d}" pathLength="1"/>
    <path class="case-pulse" d="${d}" pathLength="1"/>
  </g>`
}

function boundary(d){
  return `<path class="case-boundary" d="${d}"/>`
}

function port(x,y){
  return `<g class="case-port" transform="translate(${x} ${y})">
    <circle r="5" fill="#fff" stroke="#202020"/><circle r="2.4"/>
  </g>`
}

function sessions(){
  const windows=[['claude','Claude Code'],['codex','Codex'],['claude','Claude Code']]
  return boundary('M119 9V169')+boundary('M241 9V169')+
    windows.map(([agent,name],i)=>{
      const x=58+122*i
      return `${link(`M${x} 202V144`)}
      <g transform="translate(${x} 24)">
        <rect class="case-node" x="-47" width="94" height="120" rx="10"/>
        <path d="M-47 22H47" stroke="#e7e7e7"/>
        <path d="M-36 11h.1m6 0h.1m6 0h.1" stroke="#b7b7b7" stroke-width="3.4" stroke-linecap="round"/>
        <text x="36" y="14.6" text-anchor="end" class="case-id">0${i+1}</text>
        <image href="./assets/${agent}.svg" x="-13" y="33" width="26" height="26"/>
        <text text-anchor="middle" y="77" font-size="12.5">${name}</text>
        <g stroke="#d7d7d7" stroke-width="3.4" stroke-linecap="round">
          <path d="M-31 91h${[38,27,49][i]}M-31 100h${[55,45,34][i]}"/>
          <path class="case-lesson" d="M-31 91h12m7 0h43M-31 100h34" stroke="#252525"/>
        </g>
        ${port(0,120)}
      </g>`
    }).join('')
}

// Original monochrome avatars keep the same people recognizable at both scales.
const portraits={
  Juan:'M-8 1Q-12-8-5-8Q4-14 8-6L7 1L5-4Q0-1-6-3L-7 1ZM-6 1Q0 8 6 1Q5 9 0 9Q-5 9-6 1Z',
  Pedro:'M-7 2Q-11 1-9-3Q-12-7-6-8Q-4-13 0-10Q6-12 7-8Q12-7 9-3Q11 1 7 2L6-3Q4-1 1-4Q-2-1-6-3Z',
  Nico:'M-7 2Q-11-5-5-9Q3-13 8-7Q9-4 7 2L5-4Q-1-1-5-4Z',
  Martín:'M-7 2L-9-6Q0-14 9-6L7 2L5-5H-5ZM-6 1L-3 5H3L6 1Q6 9 0 9Q-6 9-6 1Z'
}
function person(x,y,name,compact=false){
  const width=compact?(name==='Nico'?78:90):108
  const r=compact?17:22
  return `<g transform="translate(${x} ${y})">
    <rect class="case-node" x="-${width/2}" y="-${r}" width="${width}" height="${r*2}" rx="${r}"/>
    <g transform="translate(${r-width/2} 0) scale(${compact?.77:1})">
      <circle r="16" fill="#e9e9e9"/>
      <path d="M-12 10Q0 0 12 10Q0 22-12 10Z"/>
      <ellipse rx="7" ry="9" fill="#fff" stroke="#141414" stroke-width="1.1"/>
      <path d="${portraits[name]}"/>
      <path d="M-2.5 0v1m5-1v1" stroke="#111" stroke-width="1.5" stroke-linecap="round"/>
    </g>
    <text x="${r-3}" y="5" text-anchor="middle" font-size="${compact?14:16}">${name}</text>
    ${port(0,r)}
  </g>`
}

function developers(){
  return boundary('M124 4C133 34 156 60 175 81')+
    boundary('M175 81C112 92 81 136 10 156')+
    boundary('M175 81C214 90 226 153 335 171')+
    link('M58 202V145C58 116 68 108 68 74')+
    link('M180 202V188Q180 178 171 170T162 156')+
    link('M302 202V172C302 143 290 134 290 106')+
    person(68,52,'Juan')+person(290,84,'Nico')+person(162,134,'Pedro')
}

const roles=[
  ['Sec','M0-7 6-5V0Q6 4 0 7Q-6 4-6 0V-5Z'],
  ['UX','M-6 6-5 2 3-6 6-3-2 5ZM1-4 4-1'],
  ['API','M-4-4-8 0-4 4M4-4 8 0 4 4M1-6-1 6']
]
function team(right){
  const y=right?54:120,x=right?309:48,w=right?222:138
  const start=right?264:87,dir=right?-1:1
  const workers=roles.map(([role,symbol],i)=>{
    const row=y+(i-1)*33
    const d=`M${start} ${y}C${start+13*dir} ${y} ${w-45*dir} ${row} ${w-31*dir} ${row}`
    return `${link(d,true)}
      <g transform="translate(${w} ${row})">
        <rect class="case-node" x="-31" y="-13" width="62" height="26" rx="13"/>
        <path d="${symbol}" transform="translate(-16 0)" fill="none" stroke="#313131" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
        <text text-anchor="middle" x="8" y="4.5" font-size="13">${role}</text>
        <circle class="case-received" cx="${26*dir}" cy="-9" r="4.5" stroke="white" stroke-width="1.5"/>
      </g>`
  }).join('')
  return link(right?'M302 202V154C302 121 309 105 309 71':'M58 202V180C58 163 48 157 48 137')+
    workers+person(x,y,right?'Martín':'Nico',true)
}

function swarm(){
  return boundary('M13 55C109 51 164 13 182 88S272 153 347 151')+team(false)+team(true)
}

export function useCases(l,caps,icon,mark){
  const cases=[
    {
      label:l('Agents','Agentes'),
      before:l('Each session starts from scratch.','Cada sesión arranca de cero.'),
      problem:l('You switch from Claude Code to Codex and have to explain the same payment bug all over again.','Pasás de Claude Code a Codex y tenés que volver a explicar por qué se duplicó un cobro.'),
      after:l('Sessions share memory.','Una sesión aprende de otra.'),
      example:l('Claude Code finds a way to prevent duplicate charges. Codex gets that tip in the next session.','Claude Code descubre cómo evitar cobros duplicados. Codex recibe esa pista en la siguiente sesión.'),
      draw:sessions
    },{
      label:l('Developers','Desarrolladores'),
      before:l('Each dev has a different fix.','Cada dev lo hace a su manera.'),
      problem:l('Juan has already fixed the retry bug. Nico and Pedro are still trying ideas he ruled out.','Juan ya resolvió el error en los reintentos. Nico y Pedro siguen probando lo que él descartó.'),
      after:l('The team shares what works.','El equipo comparte lo aprendido.'),
      example:l('Juan fixes a retry bug. When Nico and Pedro run into it, their agents can use his fix.','Juan corrige un error en los reintentos. Si vuelve a pasar, los agentes de Nico y Pedro ya conocen la solución.'),
      draw:developers
    },{
      label:l('Company swarm','Swarm empresarial'),
      before:l('Teams follow different rules.','El criterio se diluye.'),
      problem:l('When a payment fails, one team’s agents retry it while another team’s agents cancel it.','Ante el mismo pago fallido, los agentes de un equipo reintentan el cobro y los del otro lo cancelan.'),
      after:l('One standard across teams.','Un criterio para todo el swarm.'),
      example:l('Security, UX and API agents across teams get the same guidance on when to retry a failed payment.','Los agentes de seguridad, UX y API de toda la empresa comparten una regla sobre cuándo reintentar un pago.'),
      draw:swarm
    }
  ]
  return `<section class="wrap section cases" id="use-cases" aria-labelledby="cases-title">
    ${caps(l('Use cases','Casos de uso'))}
    <div class="cases-heading">
      <h2 id="cases-title">${l('From one session to the whole company.','De una sesión a toda la empresa.')}</h2>
      <div class="cases-toggle" role="group" aria-label="${l('Compare all three cases','Comparar los tres casos')}" hidden>
        <button type="button" data-side="before">${l('Without Criteria','Sin Criteria')}</button>
        <button type="button" data-side="after">${mark('criteria')}${l('With Criteria','Con Criteria')}</button>
      </div>
    </div>
    <div class="cases-grid">
      ${cases.map(({label,before,problem,after,example,draw},i)=>`<article class="case" aria-label="${label}">
        <div class="case-top">
          <span><b>0${i+1}</b>${label}</span>
          <button class="icon-btn case-play" type="button" hidden>
            ${icon('pause','case-pause')}${icon('play','case-resume')}${icon('replay','case-replay')}
            <svg class="case-clock" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="17" pathLength="1"/></svg>
          </button>
        </div>
        <div class="case-stage" aria-hidden="true">
          <svg viewBox="0 0 360 246" class="case-scene">${draw()}</svg>
          <div class="case-layer">${mark('criteria')}Criteria</div>
        </div>
        <div class="case-copy">
          <div class="case-before"><h3>${before}</h3><p>${problem}</p></div>
          <div class="case-after"><h3>${after}</h3><p>${example}</p></div>
        </div>
      </article>`).join('')}
    </div>
  </section>`
}
