export const headers = {
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
}
export const insertSql = 'INSERT INTO requests (id,email,company,purpose,locale,created) VALUES(?,?,?,?,?,?) ON CONFLICT(email,purpose) DO NOTHING'
export const countSql = 'SELECT total FROM waitlist_stats WHERE id=1'

export function registration(input, pathname) {
  const {email,company='',locale}=input??{}
  const purpose=pathname==='/api/waitlist'?'access':input?.purpose
  if(typeof email!=='string'||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
     typeof company!=='string'||company.length>120||!['access','pilot'].includes(purpose)||!['es','en'].includes(locale))return null
  return {purpose,values:[crypto.randomUUID(),email.toLowerCase().trim(),company.trim(),purpose,locale,new Date().toISOString()]}
}
