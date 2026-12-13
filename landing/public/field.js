// Three living layers. Points share a travelling wave and respond to the viewer's hand.
export function createField(root){
  const canvas=root.querySelector('canvas')
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  const motion=matchMedia('(prefers-reduced-motion: reduce)')
  let w,h,dpr,t=0,px=0,py=0,tx=0,ty=0,last=0,frame=0,visible=true,suspended=false,paused=motion.matches
  const toggle=root.querySelector('button')
  const pi=Math.PI, sin=Math.sin,cos=Math.cos
  let rows=0,grid=[]
  function mesh(size){
    rows=size
    grid=[]
    for(let i=0;i<size;i++)for(let j=0;j<size;j++){
      const a=i/(size-1)-.5,b=j/(size-1)-.5
      const x=a-b,y=a+b
      grid.push({x,y,edge:Math.max(Math.abs(a),Math.abs(b))*2,dist:Math.hypot(x+.21,y+.07)})
    }
    grid.sort((a,b)=>a.y-b.y)
  }
  function paint(){
    ctx.setTransform(dpr,0,0,dpr,0,0)
    ctx.clearRect(0,0,w,h)
    const s=Math.min(w*.478,h*.57),ox=w*.5,oy=h*.503
    const phase=t*.46, swing=.115+.08*sin(phase*.4)+px*.17,tilt=.322+.023*sin(phase*.65)+py*.045
    const A=cos(swing),B=sin(swing)
    const dot=s/(rows-1)
    const pulse= t%7*.31-.18
    for(let layer=1;layer>=-1;layer--){
      const offset=phase-.36*layer
      ctx.fillStyle='#0c0c0d'
      for(let i=0;i<grid.length;i++){
        const p=grid[i],x=p.x*A-p.y*B,d=p.y*A+p.x*B
        const ripple=Math.exp(-65*(p.dist-pulse)**2)
        const f=.119*sin(4.1*x-.88*d+offset)+.048*cos(4*d+1.5*x-offset*.74)+.022*cos(5*x+4.2*d+offset*.72)-.026*ripple
        const z=d*tilt+layer*.373+f
        const perspective=1+.087*d
        const cx=ox+s*x*perspective,cy=oy+s*perspective*z
        const strength=(1+d)*.5
        const radius=dot*(.207+.225*strength+.076*sin(x*4+offset-1.2)+.018*layer+.075*ripple)*perspective
        ctx.globalAlpha=Math.min(1,.4+.64*strength-.038*layer+.17*ripple)
        ctx.beginPath()
        ctx.arc(cx,cy,radius,0,pi*2)
        ctx.fill()
      }
    }
    ctx.globalAlpha=1
  }
  function size(){
    w=canvas.clientWidth;h=canvas.clientHeight
    if(!w||!h)return
    dpr=Math.min(2.5,Math.max(1.5,devicePixelRatio||1))
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)
    const n=w<480?34:46
    if(n!==rows)mesh(n)
    paint()
  }
  function loop(now){
    if(!visible||paused||document.hidden||suspended)return
    frame=requestAnimationFrame(loop)
    if(now-last<1000/33)return
    const elapsed=Math.min(now-last,58)
    t+=elapsed/1000;last=now
    px+=(tx-px)*.075;py+=(ty-py)*.075
    paint()
  }
  function play(){
    cancelAnimationFrame(frame)
    toggle.setAttribute('aria-label',paused?toggle.dataset.play:toggle.dataset.pause)
    toggle.classList.toggle('stopped',paused)
    if(visible&&!paused&&!document.hidden&&!suspended)frame=requestAnimationFrame(loop)
  }
  root.addEventListener('pointermove',ev=>{
    if(ev.pointerType!=='mouse')return
    const box=canvas.getBoundingClientRect()
    tx=((ev.clientX-box.left)/w-.5)*2
    ty=((ev.clientY-box.top)/h-.5)*2
  })
  root.addEventListener('pointerleave',()=>{tx=ty=0})
  toggle.addEventListener('click',()=>{paused=!paused;play()})
  motion.addEventListener('change',e=>{paused=e.matches;play()})
  window.addEventListener('suspend-art',()=>{suspended=true;play()})
  window.addEventListener('resume-art',()=>{suspended=false;play()})
  new ResizeObserver(size).observe(canvas)
  new IntersectionObserver(([item])=>{visible=item.isIntersecting;play()}).observe(root)
  document.addEventListener('visibilitychange',play)
  size()
  play()
}
