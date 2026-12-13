import { createServer } from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { join, extname } from 'node:path'
import { countSql, headers, insertSql, registration } from './signup.mjs'

const root = fileURLToPath(new URL('./public/', import.meta.url))
const data = process.env.DATA_DIR || fileURLToPath(new URL('./.data',import.meta.url))
await mkdir(data, { recursive:true, mode:0o700 })
const db = new DatabaseSync(join(data,'requests.sqlite'))
db.exec(await readFile(new URL('./schema.sql',import.meta.url),'utf8'))
const waitlistCount=()=>db.prepare(countSql).get().total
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
  for(const [key,value] of Object.entries(headers))res.setHeader(key,value)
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
      const record=registration(input,pathname)
      if(!record)return reply(422,'Invalid input')
      db.prepare(insertSql).run(...record.values)
      const result=record.purpose==='access'?{ok:true,count:waitlistCount()}:{ok:true}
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
