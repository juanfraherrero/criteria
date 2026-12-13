import { countSql, headers, insertSql, registration } from './signup.mjs'

async function api(request, env, pathname) {
  const reply=(body,status=200)=>new Response(request.method==='HEAD'?null:JSON.stringify(body),{
    status, headers:{...headers,'Content-Type':'application/json','Cache-Control':'no-store','X-Robots-Tag':'noindex'}
  })
  if(!['/api/waitlist','/api/access'].includes(pathname))return reply({ok:false},404)
  if(pathname==='/api/waitlist' && ['GET','HEAD'].includes(request.method)){
    return reply({count:await env.DB.prepare(countSql).first('total')})
  }
  if(request.method!=='POST')return reply({ok:false},405)
  if(!request.headers.get('Content-Type')?.startsWith('application/json') ||
     request.headers.get('Sec-Fetch-Site')==='cross-site')return reply({ok:false},403)
  const {success}=await env.SIGNUPS.limit({key:request.headers.get('CF-Connecting-IP')||'local'})
  if(!success)return reply({ok:false},429)
  if(Number(request.headers.get('Content-Length'))>3000)return reply({ok:false},413)
  let input
  try{
    let body=''
    const decoder=new TextDecoder()
    for await(const chunk of request.body){
      body+=decoder.decode(chunk,{stream:true})
      if(body.length>3000)return reply({ok:false},413)
    }
    input=JSON.parse(body+decoder.decode())
  }catch{return reply({ok:false},400)}
  const record=registration(input,pathname)
  if(!record)return reply({ok:false},422)
  const insert=env.DB.prepare(insertSql).bind(...record.values)
  if(record.purpose==='pilot'){
    await insert.run()
    return reply({ok:true})
  }
  const [,totals]=await env.DB.batch([insert,env.DB.prepare(countSql)])
  return reply({ok:true,count:totals.results[0].total})
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url)
    const {pathname,hostname,protocol}=url
    if(hostname==='www.criteria.ar'||(hostname==='criteria.ar'&&protocol==='http:')){
      return Response.redirect('https://criteria.ar'+pathname+url.search,308)
    }
    if(pathname.startsWith('/api/')){
      try{return await api(request,env,pathname)}
      catch{return Response.json({ok:false},{status:503,headers:{'Cache-Control':'no-store'}})}
    }
    if(pathname==='/index.html')return Response.redirect(new URL('/'+url.search,url),308)
    if(pathname==='/')url.pathname='/index.html'
    const asset=await env.ASSETS.fetch(new Request(url,request))
    const response=new Response(asset.body,asset)
    for(const [key,value] of Object.entries(headers))response.headers.set(key,value)
    if(hostname!=='criteria.ar')response.headers.set('X-Robots-Tag','noindex')
    return response
  }
}
