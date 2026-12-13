// A timed, text-led product walkthrough. All illustrations are native HTML and SVG.
export function demoPosition(hash){
  const match=/^#demo=(\d{1,2})$/.exec(hash)
  return match&&+match[1]<=90?Number(match[1]):null
}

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
      l('Two agents try to reproduce the same bug. Criteria connects their sessions to the code changes your team reviewed.','Dos agentes intentan reproducir el mismo bug. Criteria vincula sus sesiones con los cambios que revisó tu equipo.')],
    [23,l('Compare','Comparar'),
      l('One agent tests each condition separately. Everything passes. The other combines them and exposes the bug. Criteria picks up on that difference.','Un agente prueba cada condición por separado y todo pasa. El otro las combina y encuentra el bug. Criteria identifica esa diferencia.')],
    [36,l('Guide','Guiar'),
      l('On the next similar task, Criteria adds the lesson to the first prompt. Another developer can benefit, even when they use a different agent.','En la próxima tarea similar, Criteria agrega la lección al primer prompt. Otro desarrollador puede aprovecharla, incluso si usa otro agente.')],
    [48,l('Two sessions','Dos sesiones'),
      l('In both sessions, Claude Code proposed tests for the same search engine. Only the tests from the session with Criteria exposed the bug.','En las dos sesiones, Claude Code propuso pruebas para el mismo buscador. Solo las de la sesión con Criteria revelaron el error.')],
    [60,l('Shared context','Contexto compartido'),
      l('The team picked a hint from an earlier Codex session. Criteria added it to Claude Code’s first prompt.','El equipo eligió una pista de una sesión anterior de Codex. Criteria la sumó al primer prompt de Claude Code.')],
    [70,l('Ten sessions','Diez sesiones'),
      l('We ran ten sessions with the same model and prompt. Without the hint, none of five exposed the bug. With Criteria, four of five did.','Usamos el mismo modelo y el mismo pedido en diez sesiones. Sin la pista, ninguna de las cinco detectó el error. Con Criteria, cuatro de cinco.')],
    [80,l('Criteria','Criteria'),
      l('Your competitors can buy the same model. They can’t buy your team’s experience. Keep it working for every agent.','Tu competencia puede comprar el mismo modelo. Lo que no puede comprar es la experiencia de tu equipo. Lo aprende uno. Lo aprovechan todos.')]
  ]
  for(const block of player.querySelectorAll('[data-art]')){
    const picture=document.querySelectorAll('.process-picture .diagram')[+block.dataset.art].cloneNode(true)
    picture.hidden=false
    block.append(picture)
  }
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
  function openAt(seconds,auto){
    current=-1
    if(!player.open)show(player)
    seek(seconds,auto)
    play.focus({preventScroll:true})
  }
  for(const btn of document.querySelectorAll('[data-demo]'))btn.addEventListener('click',()=>openAt(0,true))
  function openLinkedScene(){
    const seconds=demoPosition(location.hash)
    if(seconds!==null)openAt(seconds,false)
  }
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
  player.addEventListener('close',()=>{
    running=false
    cancelAnimationFrame(id)
    if(demoPosition(location.hash)!==null)history.replaceState(history.state,'',location.pathname+location.search)
  })
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)seek(position,false)})
  window.addEventListener('hashchange',openLinkedScene)
  openLinkedScene()
}
