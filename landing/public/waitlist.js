// The server owns the total. Tabs share an invalidation signal, never contact details.
export function initWaitlist(lang){
  const labels=lang==='es'
    ? ['en lista de espera','Recién abierta','persona en lista de espera','personas en lista de espera','Acceso anticipado']
    : ['on the waitlist','Just opened','person on the waitlist','people on the waitlist','Early access']
  const meters=Array.from(document.querySelectorAll('.wait-meter'))
  const reduce=matchMedia('(prefers-reduced-motion: reduce)')
  let count=null,version=0
  function display(n){
    if(!Number.isSafeInteger(n)||n<0||n===count)return
    const prev=count
    count=n
    const digits=String(n).padStart(3,'0')
    for(const meter of meters){
      const strip=meter.querySelector('.drums')
      while(strip.childElementCount<digits.length)strip.prepend(document.createElement('span'))
      while(strip.childElementCount>digits.length)strip.firstChild.remove()
      Array.from(strip.children).forEach((cell,index)=>{
        const next=digits[index]
        if(cell.textContent===next)return
        const old=cell.textContent
        const band=document.createElement('b')
        const span=document.createElement('i')
        span.textContent=next
        if(prev!==null&&old&&!reduce.matches&&meter.getClientRects().length){
          const from=span.cloneNode()
          from.textContent=old
          band.append(from,span)
          const anim=band.animate([{transform:'translateY(0)'},{transform:'translateY(-50%)'}],{duration:540,easing:'cubic-bezier(.19,.82,.22,1)',fill:'forwards',delay:(digits.length-index-1)*55})
          anim.onfinish=()=>{from.remove();anim.cancel()}
        }else band.append(span)
        cell.replaceChildren(band)
      })
      const label=meter.querySelector('.meter-label')
      const text=n===0?labels[0]:n===1?labels[2]:labels[3]
      const sr=document.createElement('span')
      sr.className='visually-hidden'
      sr.textContent=n+' '
      label.replaceChildren(sr,text)
      if(n===0&&!meter.closest('dialog')){
        const sub=document.createElement('span')
        sub.className='fresh'
        sub.textContent=' · '+labels[1]
        label.append(sub)
      }
      meter.classList.add('ready')
    }
  }
  async function refresh(){
    if(document.hidden)return
    const stamp=++version
    try{
      const res=await fetch('/api/waitlist',{cache:'no-store',signal:AbortSignal.timeout(8000)})
      if(!res.ok)return
      const {count:n}=await res.json()
      if(stamp===version)display(n)
    }catch{
      // Leave the last confirmed total visible if a refresh loses connection.
    }
  }
  let broadcast
  try{
    broadcast=new BroadcastChannel('criteria-waitlist')
    broadcast.onmessage=refresh
  }catch{}
  document.addEventListener('visibilitychange',refresh)
  window.addEventListener('pageshow',refresh)
  setInterval(refresh,15000)
  refresh()
  return {refresh,update(n){version++;display(n);broadcast?.postMessage('refresh')}}
}
