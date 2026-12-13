const duration=4000

// Offsets are fractions of the same four-second clock. A paused scene can be
// inspected or replayed without restarting the other two.
export function animateCase(card){
  const animations=[]
  function track(selector,frames){
    // Hold both endpoints outside the active interval. Otherwise the browser
    // interpolates back to the static, fully connected fallback.
    if(frames[0].offset>0)frames.unshift({...frames[0],offset:0})
    if(frames.at(-1).offset<1)frames.push({...frames.at(-1),offset:1})
    for(const element of card.querySelectorAll(selector)){
      const animation=element.animate(frames,{duration,fill:'both'})
      animation.pause()
      animations.push(animation)
    }
  }
  function change(selector,start,end,from,to){
    track(selector,[{offset:start,easing:'ease-in-out',...from},{offset:end,...to}])
  }
  const reveal=(selector,start,end)=>change(selector,start,end,{opacity:0},{opacity:1})
  track('.case-clock circle',[{strokeDashoffset:1},{strokeDashoffset:0}])
  change('.case-boundary',.28,.49,{opacity:1,strokeDashoffset:0},{opacity:0,strokeDashoffset:-23})
  change('.case-layer',.34,.52,
    {backgroundColor:'#fff',color:'#555',borderColor:'#cecece'},
    {backgroundColor:'#131313',color:'#fff',borderColor:'#171717'})
  change('.case-layer img',.34,.52,{filter:'invert(0)'},{filter:'invert(1)'})
  const visible={opacity:1,visibility:'visible'},hidden={opacity:0,visibility:'hidden'}
  change('.case-before',.43,.50,visible,hidden)
  change('.case-after',.50,.59,hidden,visible)
  change('.case-link:first-of-type .case-wire',.24,.44,{strokeDashoffset:-1},{strokeDashoffset:0})
  change('.case-link:not(:first-of-type) .case-wire',.44,.70,{strokeDashoffset:1},{strokeDashoffset:0})
  function pulse(selector,start,end,inward=false){
    track(selector,[
      {offset:start,strokeDashoffset:inward?-1:0,opacity:0},
      {offset:start+.02,opacity:1},
      {offset:end-.02,opacity:1},
      {offset:end,strokeDashoffset:inward?0:-1,opacity:0}
    ])
  }
  pulse('.case-link:first-of-type .case-pulse',.24,.44,true)
  pulse('.case-link:not(:first-of-type) .case-pulse',.44,.70)
  reveal('.case-port',.66,.73)
  reveal('.case-lesson',.70,.82)
  pulse('.case-branch .case-pulse',.70,.86)
  reveal('.case-received',.84,.91)
  return animations
}

export function initUseCases(root,l){
  if(!root||!Element.prototype.animate)return
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  const toggle=root.querySelector('.cases-toggle')
  const labels={play:l('Play','Reproducir'),pause:l('Pause','Pausar'),replay:l('Replay','Repetir')}
  let suspended=false
  const scenes=new Map()

  function updateToggle(){
    for(const button of toggle.querySelectorAll('button')){
      const selected=[...scenes.values()].every(scene=>scene.side===button.dataset.side)
      button.setAttribute('aria-pressed',String(selected))
    }
  }

  for(const card of root.querySelectorAll('.case')){
    const button=card.querySelector('.case-play')
    const tracks=animateCase(card)
    const clock=tracks[0]
    const scene={visible:false,side:'before',playing:false}
    scenes.set(card,scene)

    function sync(){
      const play=scene.playing&&scene.visible&&!suspended&&!document.hidden
      for(const track of tracks){
        if(play&&track.playState==='paused')track.play()
        if(!play&&track.playState==='running')track.pause()
      }
      const action=scene.playing?'pause':clock.currentTime>=duration?'replay':'play'
      button.dataset.action=action
      const comparison=scene.side==='before'?l('With Criteria','Con Criteria'):l('Without Criteria','Sin Criteria')
      button.setAttribute('aria-label',(reduced.matches?comparison:labels[action])+' · '+card.getAttribute('aria-label'))
      updateToggle()
    }
    scene.sync=sync
    scene.show=(side,animate)=>{
      scene.side=side
      scene.playing=animate
      for(const track of tracks){
        track.pause()
        track.currentTime=side==='before'||animate?0:duration
      }
      sync()
    }
    clock.onfinish=()=>{
      if(clock.currentTime<duration)return
      scene.playing=false
      sync()
    }
    button.addEventListener('click',()=>{
      if(reduced.matches){
        scene.show(scene.side==='before'?'after':'before',false)
      }else if(scene.side==='before'||clock.currentTime>=duration){
        scene.show('after',true)
      }else{
        scene.playing=!scene.playing
        sync()
      }
    })
    scene.show('after',!reduced.matches)
    button.hidden=false
  }

  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      const scene=scenes.get(entry.target.closest('.case'))
      scene.visible=entry.intersectionRatio>=.75
      scene.sync()
    }
  },{threshold:.75})
  for(const card of scenes.keys())observer.observe(card.querySelector('.case-stage'))
  toggle.hidden=false
  toggle.addEventListener('click',event=>{
    const side=event.target.closest('button')?.dataset.side
    if(side)for(const scene of scenes.values())scene.show(side,side==='after'&&!reduced.matches)
  })
  reduced.addEventListener('change',()=>{
    for(const scene of scenes.values())scene.show('after',false)
  })
  function refresh(){for(const scene of scenes.values())scene.sync()}
  document.addEventListener('visibilitychange',refresh)
  window.addEventListener('suspend-art',()=>{suspended=true;refresh()})
  window.addEventListener('resume-art',()=>{suspended=false;refresh()})
}
