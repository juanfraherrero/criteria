// Operator-only CSV export. Never served by the public HTTP process.
import { DatabaseSync } from 'node:sqlite'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import { join } from 'node:path'
const data=process.env.DATA_DIR || fileURLToPath(new URL('./.data',import.meta.url))
const purpose=process.argv.includes('--pilots')?'pilot':'access'
const sql='select email,company,locale,created from requests where purpose=? order by created, rowid'
function readRows(){
  if(process.argv.includes('--d1')){
    const cmd=sql.replace('?',"'"+purpose+"'")
    const output=execFileSync('wrangler',['d1','execute','criteria-landing-waitlist','--remote','--json','--command',cmd],
      {encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','inherit']})
    return JSON.parse(output)[0].results
  }
  const db=new DatabaseSync(join(data,'requests.sqlite'),{readOnly:true})
  try{return db.prepare(sql).all(purpose)}finally{db.close()}
}
function asCell(value){
  const safe=/^\s*[=+@-]/.test(value)?"'"+value:value
  return '"'+safe.replaceAll('"','""')+'"'
}
const rows=readRows()
console.log('email,company,language,joined_utc')
for(const {email,company,locale,created} of rows)console.log([email,company,locale,created].map(asCell).join(','))
