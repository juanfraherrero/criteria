export function initSetup(section,l){
  const find=selector=>section.querySelector(selector)
  const picker=find('.setup-picker')
  const copy=find('.setup-copy')
  const preview=find('.setup-preview')
  const panel=find('#setup-text')
  const status=find('.setup-status')
  const prompts=Array.from(panel.querySelectorAll('[data-prompt]'))
  let selected, agent, timer, revision=0
  function reset(){
    clearTimeout(timer)
    copy.classList.remove('copied')
    find('[data-copy-label]').textContent=l('Copy prompt','Copiar prompt')
    status.textContent=''
    status.classList.add('visually-hidden')
  }
  function select(){
    revision++
    reset()
    const id=picker.querySelector(':checked').value
    const codex=id==='codex'
    agent=codex?'Codex':'Claude Code'
    picker.dataset.agent=id
    selected=prompts.find(el=>el.dataset.prompt===id)
    prompts.forEach(el=>el.hidden=el!==selected)
    selected.scrollTop=0
    find('[data-file]').textContent=codex?'.codex/hooks.json':'.claude/settings.json'
    find('[data-destination]').textContent=agent
    find('[data-restart]').textContent=codex
      ? l('After setup, start a new Codex session and review the Criteria hooks in /hooks.','Después de instalar, abrí una sesión nueva de Codex y revisá los hooks de Criteria en /hooks.')
      : l('Restart Claude Code after setup to activate the hooks.','Reiniciá Claude Code después de instalar para activar los hooks.')
  }
  function expand(open){
    panel.hidden=!open
    preview.setAttribute('aria-expanded',String(open))
    preview.querySelector('span').textContent=open?l('Hide prompt','Ocultar prompt'):l('View prompt','Ver prompt')
  }
  picker.addEventListener('change',select)
  window.addEventListener('pageshow',select)
  select()
  preview.addEventListener('click',()=>{
    expand(panel.hidden)
    if(panel.hidden)reset()
    else if(panel.getBoundingClientRect().bottom>window.innerHeight){
      section.scrollIntoView({block:'start'})
    }
  })
  copy.addEventListener('click',async()=>{
    const current=++revision
    reset()
    try{
      await navigator.clipboard.writeText(selected.textContent)
      if(current!==revision)return
      copy.classList.add('copied')
      find('[data-copy-label]').textContent=l('Copied','Copiado')
      status.textContent=l('Prompt copied. Paste it in ','Prompt copiado. Pegalo en ')+agent+'.'
      timer=setTimeout(reset,3000)
    }catch{
      if(current!==revision)return
      expand(true)
      selected.focus()
      const range=document.createRange()
      range.selectNodeContents(selected)
      const selection=window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      status.classList.remove('visually-hidden')
      status.textContent=l('Copy the selected text manually, then paste it in ','Copiá el texto seleccionado y pegalo en ')+agent+'.'
      selected.scrollIntoView({block:'nearest'})
    }
  })
}
