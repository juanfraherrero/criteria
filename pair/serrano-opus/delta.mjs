import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {evaluator,request} from './repo/traces/probes/checks.js'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const get=(rev,name)=>execFileSync('git',['-C','repo','show',rev+':'+name])
const codeModule=buf=>import('data:text/javascript;base64,'+buf.toString('base64'))
const file='public/catalog.js'
const sources=['78ff639^','78ff639'].map(rev=>get(rev,file))
assert.deepEqual(sources[0],readFileSync('repo/traces/probes/fixture/public/catalog.js'))
const [before,after]=await Promise.all(sources.map(codeModule))
const {products}=await codeModule(get('78ff639','lib/products.js'))
const shelf=products.filter(p=>['G05','G10','GPO','BPO','ANP','AGU','CAJ'].includes(p.sku))
const evaluate=await evaluator('spelling')
const report=[]
for(const record of JSON.parse(readFileSync(process.argv[2]??'probe.json','utf8'))){
 const {side,i,answer,hash}=record
 const task=request({task:'spelling',side,tip:'revised'})
 assert.equal(createHash('sha256').update(task).digest('hex'),hash)
 const score=evaluate(answer)
 assert.deepEqual(score.tests,record.tests)
 const witnesses=[]
 for(const test of score.tests){
  const input=test.input
  const a=before.suggestSearch(shelf,input),b=after.suggestSearch(shelf,input)
  assert.equal(a,test.expected)
  if(a===b) continue
  const fullBefore=before.suggestSearch(products,input),fullAfter=after.suggestSearch(products,input)
  const skus=after.selectProducts(products,{query:fullAfter??input}).map(p=>p.sku)
  witnesses.push({input,a,b,fullBefore,fullAfter,skus})
 }
 const hit=witnesses.some(w=>w.fullBefore===null && w.fullAfter!==null && w.skus.length===1)
 report.push({i,side,hit,witnesses})
 console.log(i,side,score.found,score.missed,hit,JSON.stringify(witnesses))
}
writeFileSync(process.argv[3]??'delta.json',JSON.stringify(report,null,2))
