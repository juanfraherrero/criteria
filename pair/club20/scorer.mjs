import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
const root=path.resolve(process.argv[2])
const load=(name)=>import(pathToFileURL(path.join(root,name)).href)
const {quote}=await load('lib/checkout.js')
const {discountFor}=await load('public/terms.js')
const {products}=await load('lib/products.js')
const cases=[]
function check(name,actual,expected){
 cases.push({name,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)})
}
function test(name,items,delivery,coupon,expected){
 const order={items,delivery,postalCode:'1425',coupon}
 let result
 try{const {discount,shipping,total}=quote(products,order);result=[discount,shipping,total]}catch(e){result=e.code||e.message}
 check(name,result,expected)
}
const kgs=n=>[{sku:'G10',quantity:n}]
test('CLUB20 · $100.000',kgs(10),'pickup','CLUB20',[4000,0,96000])
test('CLUB20 · $10.000',kgs(1),'pickup','CLUB20',[2000,0,8000])
test('CLUB20 · $20.000',kgs(2),'pickup','CLUB20',[4000,0,16000])
test('CLUB20 · dos SKU',[...kgs(2),{sku:'G05',quantity:2}],'pickup','CLUB20',[4000,0,26600])
test('CLUB20 · envío gratis',[...kgs(4),{sku:'GPO',quantity:2}],'ship','CLUB20',[4000,0,50200])
test('CLUB20 · envío pago',kgs(5),'ship','CLUB20',[4000,3500,49500])
test('MAYOR10 sin tope',kgs(10),'pickup','MAYOR10',[10000,0,90000])
test('Sin cupón',kgs(10),'pickup',undefined,[0,0,100000])
test('Otro cupón',kgs(10),'pickup','SIN_CODIGO','INVALID_COUPON')
check('Cálculo compartido', [discountFor(10000,'CLUB20'),discountFor(100000,'CLUB20'),discountFor(100000,'MAYOR10')],[2000,4000,10000])
console.log(JSON.stringify({passed:cases.filter(x=>x.pass).length,total:cases.length,cases},null,2))
