import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {once} from 'node:events'
import {get as httpGet} from 'node:http'
import {fileURLToPath} from 'node:url'
import './build.mjs'
import {animateCase} from './public/use-cases.js'
import {demoPosition} from './public/player.js'
import worker from './worker.mjs'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))

test('local landing, both languages and the two contact flows',async t=>{
  const scratch=mkdtempSync(join(tmpdir(),'criteria-site-test-'))
  const server=spawn(process.execPath,['--no-warnings','server.mjs'],{env:{...process.env,HOST:'127.0.0.1',PORT:'0',DATA_DIR:scratch}})
  t.after(async()=>{
    if(server.exitCode===null){
      server.kill()
      await once(server,'exit')
    }
    rmSync(scratch,{recursive:true,force:true})
  })
  server.stderr.on('data',err=>console.error(String(err)))
  const startup=await Promise.race([
    once(server.stdout,'data'),
    once(server,'exit').then(([code])=>{throw Error('Test server exited with '+code)})
  ])
  const url='http://127.0.0.1:'+String(startup[0]).match(/listening on (\d+)/)[1]
  const get=path=>fetch(url+path)
  const origin='https://criteria.ar'
  const sitemap=await get('/sitemap.xml')
  assert.match(sitemap.headers.get('content-type'),/application\/xml/)
  const pages=[...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1])
  assert.deepEqual(pages,[origin+'/',origin+'/es.html'])
  assert.ok((await (await get('/robots.txt')).text()).includes('Sitemap: '+origin+'/sitemap.xml'))
  const [alias]=await once(httpGet(url+'/es.html?source=demo',{headers:{Host:'www.criteria.ar'}}),'response')
  alias.resume()
  assert.equal(alias.statusCode,308)
  assert.equal(alias.headers.location,origin+'/es.html?source=demo')
  for(const [path,lang] of [['/','en'],['/es.html','es']]){
    const page=await get(path)
    assert.equal(page.status,200)
    const html=await page.text()
    assert.ok(html.includes('<html lang="'+lang+'">'))
    assert.ok(html.includes('rel="canonical" href="'+origin+path+'"'))
    for(const [locale,route] of [['en','/'],['es','/es.html'],['x-default','/']]){
      assert.ok(html.includes('hreflang="'+locale+'" href="'+origin+route+'"'))
    }
    assert.doesNotMatch(html,/thought|undefined|\$\{/i)
    const controls=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1])
    assert.equal(new Set(controls).size,controls.length)
    for(const link of html.matchAll(/href="#([^"]+)"/g))assert.ok(controls.includes(link[1]))
    for(const link of new Set([...html.matchAll(/(?:src|href)="\.([^"]+)"/g)].map(m=>m[1])))assert.equal((await get(link)).status,200)
    assert.equal(html.match(/class="pair-result"/g).length,5)
    assert.equal(html.match(/class="matched"/g).length,4)
    assert.equal(html.match(/class="shot(?: night)?"/g).length,8)
  }
  const post=(payload,endpoint='/api/access')=>fetch(url+endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})
  const lead={email:'qa@example.com',company:'Example',purpose:'access',locale:'es'}
  assert.equal((await post({...lead,email:'not-an-email'})).status,422)
  assert.equal((await post({...lead,company:'1'.repeat(121)})).status,422)
  const count=async()=>await (await get('/api/waitlist')).json()
  assert.deepEqual(await count(),{count:0})
  assert.deepEqual(await (await post(lead,'/api/waitlist')).json(),{ok:true,count:1})
  assert.deepEqual(await (await post({...lead,email:' QA@EXAMPLE.COM '})).json(),{ok:true,count:1})
  assert.deepEqual(await (await post({...lead,purpose:'pilot',locale:'en'})).json(),{ok:true})
  assert.deepEqual(await count(),{count:1})
  const parallel=await Promise.all(Array.from({length:4},async()=>await (await post({...lead,email:'other@example.com'},'/api/waitlist')).json()))
  assert.ok(parallel.every(r=>r.ok&&r.count===2))
  assert.deepEqual(await count(),{count:2})
  assert.equal((await get('/requests.sqlite')).status,404)
  const db=new DatabaseSync(join(scratch,'requests.sqlite'),{readOnly:true})
  assert.equal(db.prepare('select count(*) as n from requests').get().n,3)
  db.close()
  const exportList=(...args)=>execFileSync(process.execPath,['--no-warnings','leads.mjs',...args],{
    env:{...process.env,DATA_DIR:scratch},encoding:'utf8'
  }).trim().split('\n')
  const list=exportList()
  assert.equal(list.length,3)
  assert.match(list[1],/^"qa@example.com","Example","es"/)
  assert.match(list[2],/^"other@example.com"/)
  const pilots=exportList('--pilots')
  assert.equal(pilots.length,2)
  assert.match(pilots[1],/^"qa@example.com","Example","en"/)
})
test('three use cases connect agents, developers and the company in four seconds',()=>{
  for(const [file,comparison] of [['index.html','Without Criteria'],['es.html','Sin Criteria']]){
    const html=readFileSync(join('public',file),'utf8')
    const section=html.match(/id="use-cases"([\s\S]*?)<\/section>/)[1]
    assert.ok(section.includes('data-side="before">'+comparison))
    const cards=section.split('<article class="case"').slice(1)
    const count=(card,name)=>card.split('class="case-'+name+'"').length-1
    assert.deepEqual(cards.map(card=>count(card,'link')),[3,3,2])
    assert.deepEqual(cards.map(card=>count(card,'branch')),[0,0,6])
    assert.equal(cards[0].split('<image ').length-1,3)
    for(const name of ['Juan','Nico','Pedro'])assert.ok(cards[1].includes('>'+name+'</text>'))
    for(const role of ['Sec','UX','API'])assert.equal(cards[2].split('>'+role+'</text>').length-1,2)
    for(const card of cards){
      assert.ok(count(card,'boundary')>0)
      for(const name of ['layer','before','after'])assert.equal(count(card,name),1)
    }
  }
  // Inspect the Web Animations keyframes without a browser or a wall-clock delay.
  const tracks=new Map()
  animateCase({querySelectorAll(selector){
    return [{animate(frames,options){
      assert.equal(options.duration,4000)
      tracks.set(selector,frames)
      return {pause(){}}
    }}]
  }})
  for(const [selector,from,to] of [
    ['.case-boundary',1,0],['.case-port',0,1],['.case-received',0,1],
    ['.case-before',1,0],['.case-after',0,1]
  ]){
    const frames=tracks.get(selector)
    assert.deepEqual([frames[0].offset,frames[0].opacity],[0,from])
    assert.deepEqual([frames.at(-1).offset,frames.at(-1).opacity],[1,to])
  }
})
test('agent setup matches the selected CLI, project and language',()=>{
  for(const file of ['index.html','es.html']){
    const html=readFileSync(join('public',file),'utf8')
    const setup=html.match(/<section class="setup"[^>]*>([\s\S]*?)<\/section>/)[1]
    assert.ok(setup.includes(file==='es.html'?'Copiar prompt':'Copy prompt'))
    assert.ok(setup.includes('data-access="access"'))
    const prompts=[...setup.matchAll(/<pre data-prompt="(\w+)"[^>]*>([^<]+)<\/pre>/g)]
    assert.deepEqual(prompts.map(m=>m[1]),['claude','codex'])
    for(const [,agent,text] of prompts){
      assert.ok(setup.includes('type="radio" name="agent" value="'+agent+'"'))
      assert.ok(text.startsWith(file==='es.html'?'Instalá Criteria':'Install Criteria'))
      assert.ok(text.includes('https://github.com/juanfraherrero/criteria/releases/tag/v0.1.0'))
      assert.match(text,/checksums\.txt[\s\S]+SHA-256/)
      assert.ok(text.includes(agent==='claude'?'.claude/settings.json':'.codex/hooks.json'))
      assert.ok(text.includes('criteria install --agent '+agent+' --scope project'))
      assert.ok(text.includes('criteria status --agent '+agent+' --scope project'))
      assert.equal(text.includes(' in /hooks')||text.includes(' en /hooks'),agent==='codex')
      assert.doesNotMatch(text,/--server|--token|--scope user|sudo /)
    }
  }
})

test('fifty saved queries, five pairs, outcomes derived from matches',()=>{
  const trials=JSON.parse(readFileSync('trials.json','utf8'))
  assert.equal(trials.length,5)
  const totals=[0,0]
  for(const pair of trials)pair.forEach(({queries,found},i)=>{
    assert.equal(queries.length,5)
    assert.ok(found.every(m=>queries.includes(m.query)))
    if(found.length)totals[i]++
  })
  assert.deepEqual(totals,[0,4])
})

test('the demo compares one saved pair before showing all ten sessions',()=>{
  const trials=JSON.parse(readFileSync('trials.json','utf8'))
  for(const [file,miss,hit] of [['index.html','Bug missed','Bug found'],['es.html','Error oculto','Error detectado']]){
    const html=readFileSync(join('public',file),'utf8')
    const demo=html.split('<dialog id="demo"')[1]
    const shots=demo.split('<div class="shot"')
    const number=Number(shots[5].match(/data-replay-pair="(\d+)"/)[1])
    assert.equal(number,2)
    assert.ok(html.includes('aria-pressed="true" data-pair="'+(number-1)+'"'))
    const labels=[...shots[5].matchAll(/<\/svg>([^<]+)<\/strong>/g)].map(m=>m[1])
    assert.deepEqual(labels,trials[number-1].map(group=>group.found.length?hit:miss))
    assert.match(shots[6],/Codex[\s\S]*Claude Code/)
    const totals=[...shots[7].matchAll(/<span>(\d+)<em>\/(\d+)<\/em>/g)].map(m=>[+m[1],+m[2]])
    assert.deepEqual(totals,[0,1].map(i=>[trials.filter(pair=>pair[i].found.length).length,trials.length]))
    assert.match(demo,/type="range" min="0" max="90"/)
    assert.doesNotMatch(demo,/269|garnolas|class="queries"/i)
    assert.match(html.split('<dialog id="demo"')[0],/garnolas golden 1 kg/)
  }
})

test('demo links accept only whole seconds within the walkthrough',()=>{
  for(const seconds of [0,48,50,60,70,90])assert.equal(demoPosition('#demo='+seconds),seconds)
  for(const hash of ['','#use-cases','#demo=','#demo=-1','#demo=1.5','#demo=91','#demo=50s']){
    assert.equal(demoPosition(hash),null)
  }
})

test('Cloudflare hosts, signup storage and private responses',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(readFileSync('schema.sql','utf8'))
  const env={
    ASSETS:{fetch:async req=>new Response(new URL(req.url).pathname)},
    SIGNUPS:{limit:async()=>({success:true})},
    DB:{
      prepare(sql){
        const stmt=db.prepare(sql)
        return {
          first:col=>stmt.get()[col],
          bind:(...args)=>({run:()=>stmt.run(...args)}),
          all:()=>stmt.all()
        }
      },
      batch:([insert,count])=>[insert.run(),{results:count.all()}]
    }
  }
  const visit=(url,options)=>worker.fetch(new Request(url,options),env)
  const api='https://criteria.ar/api/waitlist'
  const submit=(email,purpose='access')=>visit(purpose==='access'?api:'https://criteria.ar/api/access',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,locale:'en',purpose})
  })
  assert.equal((await visit('https://www.criteria.ar/es.html?q=1')).headers.get('location'),'https://criteria.ar/es.html?q=1')
  assert.equal((await visit('http://criteria.ar/')).status,308)
  assert.equal(await (await visit('https://criteria.ar/')).text(),'/index.html')
  assert.equal(await (await visit('https://criteria.ar/es.html')).text(),'/es.html')
  assert.equal((await submit('oops')).status,422)
  for(const address of ['Worker@example.com',' worker@example.com ']){
    assert.deepEqual(await (await submit(address)).json(),{ok:true,count:1})
  }
  assert.deepEqual(await (await submit('example@example.com','pilot')).json(),{ok:true})
  const res=await visit(api)
  assert.equal(res.headers.get('cache-control'),'no-store')
  assert.deepEqual(await res.json(),{count:1})
  db.exec("DELETE FROM requests WHERE purpose='access'")
  assert.deepEqual(await (await visit(api)).json(),{count:0})
  env.SIGNUPS.limit=async()=>({success:false})
  assert.equal((await submit('another@example.com')).status,429)
})
