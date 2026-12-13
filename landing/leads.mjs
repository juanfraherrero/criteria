// Local-only CSV export. Never served by the public HTTP process.
import { DatabaseSync } from 'node:sqlite'
import {fileURLToPath} from 'node:url'
import { join } from 'node:path'
const data=process.env.DATA_DIR || fileURLToPath(new URL('./.data',import.meta.url))
const db=new DatabaseSync(join(data,'requests.sqlite'),{readOnly:true})
const pilot=process.argv.includes('--pilots')
const rows=db.prepare('select email,company,locale,created from requests where purpose=? order by created, rowid').all(pilot?'pilot':'access')
function asCell(value){
  const safe=/^\s*[=+@-]/.test(value)?"'"+value:value
  return '"'+safe.replaceAll('"','""')+'"'
}
console.log('email,company,language,joined_utc')
for(const row of rows)console.log(Object.values(row).map(asCell).join(','))
db.close()
