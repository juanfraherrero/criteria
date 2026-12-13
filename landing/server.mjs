import { createServer } from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { join, extname } from 'node:path'
import { randomUUID } from 'node:crypto'

const root = fileURLToPath(new URL('./public/', import.meta.url))
const data = process.env.DATA_DIR || fileURLToPath(new URL('./.data',import.meta.url))
await mkdir(data, { recursive:true, mode:0o700 })
const db = new DatabaseSync(join(data,'requests.sqlite'))
db.exec(`CREATE TABLE IF NOT EXISTS requests(
  id TEXT PRIMARY KEY, email TEXT NOT NULL, company TEXT NOT NULL,
  purpose TEXT NOT NULL, locale TEXT NOT NULL, created TEXT NOT NULL,
  UNIQUE(email, purpose)
)`)
const insertSql = 'INSERT INTO requests VALUES(?,?,?,?,?,?) ON CONFLICT(email,purpose) DO NOTHING'
function waitlistCount(){
  return db.prepare("SELECT count(*) AS total FROM requests WHERE purpose = 'access'").get().total
}
const mime = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json'}
mime['.txt']='text/plain; charset=utf-8'
mime['.xml']='application/xml; charset=utf-8'
const sent = new Map()
setInterval(()=>sent.clear(),60000).unref()
const server = createServer(async(req,res)=>{
  function reply(code,text,type='text/plain; charset=utf-8'){
    res.writeHead(code,{'Content-Type':type})
    res.end(req.method==='HEAD'?null:text)
  }
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
  try {
    const {pathname,search} = new URL(req.url,'http://localhost')
    if(req.headers.host?.toLowerCase().split(':')[0]==='www.criteria.ar'){
      res.setHeader('Location','https://criteria.ar'+pathname+search)
      return reply(308,'')
    }
    if(pathname.startsWith('/api/'))res.setHeader('X-Robots-Tag','noindex')
    if(pathname==='/api/waitlist' && ['GET','HEAD'].includes(req.method)){
      res.setHeader('Cache-Control','no-store')
      return reply(200,JSON.stringify({count:waitlistCount()}),mime['.json'])
    }
    if((pathname==='/api/access'||pathname==='/api/waitlist') && req.method==='POST'){
      res.setHeader('Cache-Control','no-store')
      if(!req.headers['content-type']?.startsWith('application/json')||req.headers['sec-fetch-site']==='cross-site')return reply(403,'Not accepted')
      const key=req.socket.remoteAddress
      sent.set(key,(sent.get(key)||0)+1)
      if(sent.get(key)>30)return reply(429,'Try again later')
      let body=''
      req.setEncoding('utf8')
      for await(const chunk of req){
        body+=chunk
        if(body.length>3000)return reply(413,'Too large')
      }
      let input
      try{input=JSON.parse(body)}catch{return reply(400,'Invalid input')}
      const {email,company='',locale}=input??{}
      const purpose=pathname==='/api/waitlist'?'access':input?.purpose
      if(typeof email!=='string'||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
         typeof company!=='string'||company.length>120||!['access','pilot'].includes(purpose)||!['es','en'].includes(locale))return reply(422,'Invalid input')
      db.prepare(insertSql).run(randomUUID(),email.toLowerCase().trim(),company.trim(),purpose,locale,new Date().toISOString())
      const result=purpose==='access'?{ok:true,count:waitlistCount()}:{ok:true}
      return reply(200,JSON.stringify(result),mime['.json'])
    }
    if(!['GET','HEAD'].includes(req.method))return reply(405,'Method not allowed')
    const filename=pathname==='/'?'index.html':pathname.slice(1)
    if(!/^(?:assets\/)?[A-Za-z0-9_-]+\.[a-z0-9]+$/.test(filename)||!mime[extname(filename)])return reply(404,'Not found')
    const file=await readFile(join(root,filename))
    res.setHeader('Cache-Control',filename.startsWith('assets/')?'public, max-age=86400':'no-cache')
    return reply(200,file,mime[extname(filename)])
  }catch(err){if(err.code!=='ENOENT')console.error(err.name,err.code);if(!res.headersSent)reply(err.code==='ENOENT'?404:500,'Unavailable')}
})
server.listen(Number(process.env.PORT||4188),process.env.HOST||'127.0.0.1',()=>console.log('Criteria listening on '+server.address().port))
