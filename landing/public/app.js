import {initWaitlist} from './waitlist.js'
import {createField} from './field.js'
import {initDemo} from './player.js'
import {initSetup} from './setup.js'
import {initUseCases} from './use-cases.js'
const $=s=>document.querySelector(s)
const all=s=>Array.from(document.querySelectorAll(s))
const lang=document.documentElement.lang
const l=(en,es)=>lang==='es'?es:en
createField($('.art'))
initSetup($('#install'),l)
initUseCases($('#use-cases'),l)

const menu=$('#toggle-nav')
function menuState(open){
  menu.setAttribute('aria-expanded',String(open))
  $('#mobile-nav').hidden=!open
}
menu.addEventListener('click',()=>menuState($('#mobile-nav').hidden))
document.addEventListener('click',ev=>{
  if(!ev.target.closest('#toggle-nav'))menuState(false)
})
document.addEventListener('keydown',ev=>{
  if(ev.key==='Escape'&&!$('#mobile-nav').hidden){
    menuState(false)
    menu.focus()
  }
})
matchMedia('(max-width:940px)').addEventListener('change',()=>menuState(false))
const anchors=all('.nav a')
const sections=anchors.map(a=>$(a.hash))
function currentSection(){
  const threshold=window.innerHeight*.36
  sections.forEach((section,i)=>{
    const {top,bottom}=section.getBoundingClientRect()
    if(top<=threshold&&bottom>threshold)anchors[i].setAttribute('aria-current','location')
    else anchors[i].removeAttribute('aria-current')
  })
}
currentSection()
window.addEventListener('scroll',currentSection,{passive:true})
document.querySelector('.locale').addEventListener('click',e=>{
  if(location.hash==='#use-cases'||(location.hash&&sections.some(s=>s.id===location.hash.slice(1))))e.currentTarget.hash=location.hash
})

const steps=all('[data-step]')
const slides=all('.process-picture .diagram')
const tags=[l('Session traces','Trazas'),l('Outcome comparison','Comparación'),l('First prompt','Primer prompt')]
function changeStep(i){
  steps.forEach((step,j)=>{
    const active=i===j
    step.setAttribute('aria-expanded',active)
    document.getElementById(step.getAttribute('aria-controls')).hidden=!active
    slides[j].hidden=!active
  })
  $('.stage-tag').textContent=tags[i]
  all('.step-bars b').forEach((bar,j)=>bar.classList.toggle('current',j===i))
  $('.process-visual').dataset.view=i
}
changeStep(0)
steps.forEach((step,i)=>{
  step.addEventListener('click',()=>changeStep(i))
  step.addEventListener('keydown',e=>{
    if(!['ArrowDown','ArrowUp'].includes(e.key))return
    e.preventDefault()
    const index=(i+(e.key==='ArrowDown'?1:-1)+steps.length)%steps.length
    steps[index].focus()
    changeStep(index)
  })
})
const observed=new IntersectionObserver(entries=>{
  for(const e of entries){
    if(!e.isIntersecting)continue
    e.target.classList.add(e.target.classList.contains('score')?'visible':'lit')
    observed.unobserve(e.target)
  }
},{threshold:.3})
observed.observe($('.evidence .score'))
observed.observe($('.final .matrix'))

// Each dialog uses native focus containment and Escape handling.
for(const dialog of all('dialog')){
  dialog.addEventListener('click',event=>{
    if(event.target===dialog){
      const box=dialog.getBoundingClientRect()
      if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)dialog.close()
    }
    if(event.target.closest('[data-dismiss],.logo'))dialog.close()
  })
  dialog.addEventListener('close',()=>window.dispatchEvent(new Event('resume-art')))
}
function show(dialog){
  window.dispatchEvent(new Event('suspend-art'))
  dialog.showModal()
  dialog.scrollTop=0
}
$('[data-evidence]').addEventListener('click',()=>show($('#method')))
const waitlist=initWaitlist(lang)
const access=$('#access'),form=$('#access form'),message=$('.problem')
let requestView=0
all('[data-access]').forEach(opener=>opener.addEventListener('click',()=>{
  requestView++
  form.querySelector('[type=submit]').disabled=false
  form.removeAttribute('aria-busy')
  const purpose=opener.dataset.access
  access.dataset.purpose=purpose
  if(purpose==='access')waitlist.refresh()
  const title=$('#form-title')
  title.textContent=purpose==='pilot'?title.dataset.pilot:title.dataset.accessTitle
  $('.request').hidden=false
  $('.received').hidden=true
  message.hidden=true
  show(access)
  form.elements.email.focus({preventScroll:true})
}))
form.addEventListener('submit',async event=>{
  event.preventDefault()
  const submit=form.querySelector('[type=submit]')
  if(submit.disabled)return
  const view=requestView
  const purpose=access.dataset.purpose
  submit.disabled=true
  form.setAttribute('aria-busy','true')
  message.hidden=true
  const values=Object.fromEntries(new FormData(form))
  try{
    const response=await fetch(purpose==='access'?'/api/waitlist':'/api/access',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...values,locale:lang,purpose}),signal:AbortSignal.timeout(12000)
    })
    const result=await response.json()
    if(!response.ok||!result.ok)throw Error('Request failed')
    if(purpose==='access')waitlist.update(result.count)
    if(view!==requestView)return
    form.reset()
    if(!access.open)return
    $('.request').hidden=true
    $('.received').hidden=false
    $('.received button').focus({preventScroll:true})
  }catch{
    if(view!==requestView||!access.open)return
    message.textContent=l('We couldn’t save your request. Please try again.','No pudimos guardar tu solicitud. Volvé a intentarlo.')
    message.hidden=false
  }finally{
    if(view===requestView){
      form.removeAttribute('aria-busy')
      submit.disabled=false
    }
  }
})
initDemo(show,l)


const panels=all('[data-subpanel]')
for(const tab of panels)tab.addEventListener('click',()=>{
  panels.forEach(btn=>{
    const active=btn===tab
    btn.setAttribute('aria-pressed',String(active))
    document.getElementById(btn.dataset.subpanel).hidden=!active
  })
})
const pairs=all('[data-pair]')
const displays=all('.pair-result')
for(const choice of pairs)choice.addEventListener('click',()=>{
  pairs.forEach((button,i)=>{
    button.setAttribute('aria-pressed',String(button===choice))
    displays[i].hidden=choice!==button
  })
})
