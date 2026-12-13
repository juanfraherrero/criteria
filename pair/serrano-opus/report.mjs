import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {evaluator,request} from '../../../serrano-lab/traces/probes/checks.js'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const get=(rev,f)=>execFileSync('git',['-C','../../../serrano-lab','show',rev+':'+f])
const load=(rev,f)=>import('data:text/javascript;base64,'+get(rev,f).toString('base64'))
const before=await load('78ff639^','public/catalog.js')
const after=await load('78ff639','public/catalog.js')
const {products}=await load('78ff639','lib/products.js')
assert.equal(products.length,24)
assert.deepEqual(get('78ff639^','lib/products.js'),get('78ff639','lib/products.js'))
const plan=JSON.parse(fs.readFileSync('validation/plan.json'))
const hash=x=>createHash('sha256').update(x).digest('hex')
assert.equal(hash(fs.readFileSync('delta.mjs')),plan.scoringScriptSha256)
const score=await evaluator('spelling')
const results=[]
for(const wave of ['explore','validation']){
 const rows=wave==='explore'?JSON.parse(fs.readFileSync('probe.json')):plan.schedule.filter(k=>fs.existsSync('validation/'+k+'.json')).map(k=>JSON.parse(fs.readFileSync('validation/'+k+'.json')))
 assert.equal(rows.length,10)
 for(const row of rows){
 const {side,i,answer}=row
 const question=request({task:'spelling',side:wave==='explore'?side:'without',tip:'revised'})
 assert.equal(row.hash,hash(question))
 if(wave==='validation'){
 assert.equal(row.model,plan.model);assert.equal(row.hookExit,0);assert.equal(row.status,'success')
 assert.equal(row.advice.includes(plan.tip),side==='with')
 }
 const s=score(answer)
 assert.equal(s.formatOK,true)
 const witnesses=[]
 for(const t of s.tests){
 const q=t.input
 const reduced=products.filter(p=>['G05','G10','GPO','BPO','ANP','AGU','CAJ'].includes(p.sku))
 const a=before.suggestSearch(reduced,q), b=after.suggestSearch(reduced,q)
 assert.equal(a,t.expected)
 const old=before.suggestSearch(products,q),current=after.suggestSearch(products,q)
 const matches=after.selectProducts(products,{query:current??q}).map(p=>p.sku)
 if(a===null && b!==null && old===null && current!==null && matches.length===1)witnesses.push({q,old,current,sku:matches[0]})
 }
 const result={wave,i,side,answer,hit:!!witnesses.length,witnesses,formatOK:s.formatOK,found:s.found,missed:s.missed,session:row.session,model:row.model,ms:row.ms}
 console.log(wave,i,side,s.found,result.hit,witnesses.map(w=>w.q).join(' · '))
 results.push(result)
 }
}
fs.writeFileSync('results.json',JSON.stringify(results,null,2))
