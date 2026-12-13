// A timed, text-led product walkthrough. All illustrations are native HTML and SVG.
export function initDemo(show,l){
  const player=document.querySelector('#demo')
  const get=s=>player.querySelector(s)
  const shots=Array.from(player.querySelectorAll('.shot'))
  const slider=get('input')
  const play=get('[data-control=play]')
  const time=get('.elapsed')
  const cues=[
    [0,l('The challenge','El desafío'),
      l('Imagine a hundred agents working in parallel. One figures out how to catch a costly bug. How do the other 99 find out?','Imaginate cien agentes trabajando en paralelo. Uno aprende a detectar un error carísimo. ¿Cómo se enteran los otros 99?')],
    [11,l('Capture','Registrar'),
      l('Take a checkout retry. Two agents tackle the same issue. Criteria connects their sessions to the code changes your team reviewed.','Imaginá un reintento de compra. Dos agentes resuelven el mismo problema. Criteria vincula sus sesiones con los cambios que revisó tu equipo.')],
    [23,l('Compare','Comparar'),
      l('One approach creates a second order after a timeout. The other reuses the same ID. Criteria looks for decisions like this across successful attempts.','Tras un pago sin respuesta, un intento duplica el pedido. El otro reutiliza el mismo ID. Criteria busca decisiones como esta entre los intentos exitosos.')],
    [36,l('Guide','Guiar'),
      l('On the next similar task, Criteria adds the lesson to the first prompt. Another developer can benefit, even when they use a different agent.','En la próxima tarea similar, Criteria agrega la lección al primer prompt. Otro desarrollador puede aprovecharla, incluso si usa otro agente.')],
    [48,l('The experiment','El experimento'),
      l('Does shared context help? We tested it on a store’s search engine. It understood plurals and corrected typos. Combine them, and the product disappeared.','¿Sirve compartir contexto? Lo probamos en el buscador de una tienda. Entendía plurales y corregía errores de tipeo. Al combinarlos, el producto desaparecía.')],
    [60,l('The handoff','La transferencia'),
      l('We asked Claude Code for five test queries. Half the sessions received a tip the team selected from earlier Codex work.','Le pedimos cinco búsquedas de prueba a Claude Code. La mitad de las sesiones recibió una pista elegida por el equipo a partir del trabajo con Codex.')],
    [70,l('Ten sessions','Diez sesiones'),
      l('Without the tip, none of five sessions exposed the bug. With Criteria, four out of five did. Same model. Same prompt.','Sin la pista, ninguna de cinco sesiones expuso el error. Con Criteria, cuatro de cinco. Mismo modelo. Mismo prompt.')],
    [80,l('Criteria','Criteria'),
      l('Your competitors can buy the same model. They can’t buy your team’s experience. Keep it working for every agent.','Tu competencia puede comprar el mismo modelo. Lo que no puede comprar es la experiencia de tu equipo. Lo aprende uno. Lo aprovechan todos.')]
  ]
  for(const block of player.querySelectorAll('[data-art]')){
    const picture=document.querySelectorAll('.process-picture .diagram')[+block.dataset.art].cloneNode(true)
    picture.hidden=false
    block.append(picture)
  }
  get('.queries').append(document.querySelector('.sample').cloneNode(true))
  const label=seconds=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
  let position=0,start=0,current=-1,running=false,id
  const render=()=>{
    const index=cues.findLastIndex(([sec])=>sec<=position)
    if(current!==index){
      shots.forEach((s,i)=>s.hidden=i!==index)
      current=index
      player.toggleAttribute('data-night',index===7)
      get('.chapter').textContent='0'+(index+1)+' / '+cues[index][1]
      get('.subtitles').textContent=cues[index][2]
      shots[7].querySelector('.matrix').classList.remove('lit')
    }
    if(index===7)shots[index].querySelector('.matrix').classList.toggle('lit',position>81)
    slider.value=position.toFixed(1)
    time.textContent=label(position)
    slider.setAttribute('aria-valuetext',label(position))
    const state=running?'pause':position===90?'replay':'play'
    if(play.dataset.state!==state){
      play.dataset.state=state
      play.setAttribute('aria-label',state==='pause'?l('Pause','Pausar'):state==='replay'?l('Replay','Repetir'):l('Play','Reproducir'))
    }
  }
  function frame(now){
    if(!running)return
    position=Math.min(90,Math.max(0,(now-start)/1000))
    if(position===90)running=false
    render()
    if(running)id=requestAnimationFrame(frame)
  }
  function seek(target,auto=running){
    cancelAnimationFrame(id)
    position=Math.min(90,Math.max(0,target))
    start=performance.now()-position*1000
    running=auto&&position<90
    render()
    if(running)id=requestAnimationFrame(frame)
  }
  function toggle(){seek(position===90?0:position,!running)}
  for(const btn of document.querySelectorAll('[data-demo]'))btn.addEventListener('click',()=>{
    current=-1
    show(player)
    seek(0,true)
    play.focus({preventScroll:true})
  })
  play.addEventListener('click',toggle)
  slider.addEventListener('input',()=>seek(+slider.value,false))
  get('[data-control=back]').addEventListener('click',()=>seek(cues[Math.max(0,current-1)][0]))
  get('[data-control=next]').addEventListener('click',()=>seek(cues[current+1]?.[0]??90))
  player.addEventListener('keydown',e=>{
    if(e.target===slider)return
    if(e.code==='Space'){e.preventDefault();if(!e.repeat)toggle()}
    if(e.code==='ArrowRight'||e.code==='ArrowLeft'){
      e.preventDefault()
      seek(position+(e.code==='ArrowRight'?5:-5))
    }
  })
  player.addEventListener('close',()=>{running=false;cancelAnimationFrame(id)})
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)seek(position,false)})
}
