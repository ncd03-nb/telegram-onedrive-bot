import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {build} from 'esbuild';

test('separate accounts preserve controller state and require a frozen authenticated export',async()=>{
 const bundle=await build({entryPoints:[new URL('../src/index.mjs',import.meta.url).pathname.replace(/^\/(\w:)/,'$1')],bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
 const config={payload:{host_key:'host',webhook_key:'hook',users:[],groups:true,public:true}};
 const mf=new Miniflare({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-08-01',durableObjects:{BOT_STATE:{className:'BotState',useSQLite:true}},bindings:{BOTS_CONFIG:JSON.stringify(config),STORAGE_MIGRATION_TOKEN:'migration'}});
 const call=(operation,extra={},key='migration')=>mf.dispatchFetch('https://test/api/payload/migration',{method:'POST',headers:{Authorization:'Bearer host','X-Storage-Token':'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({operation,...extra})});
 const status=()=>mf.dispatchFetch('https://test/api/payload/status',{method:'POST',headers:{Authorization:'Bearer host','Content-Type':'application/json'},body:'{}'});
 const snapshot={version:1,bot:'payload',tables:{
  meta:{columns:['id','json'],rows:[[1,JSON.stringify({bot:'payload',controller:'cloudflare',frozen:true,epoch:8,snapshot:null})]]},
  events:{columns:['id','payload','done','created'],rows:[['u:123','',1,Date.now()]]},
  cloud_jobs:{columns:['id','update_id','owner','state','created','json'],rows:[['0123456789ab',123,1,'done',1,JSON.stringify({id:'0123456789ab',state:'done',owner:1,files:[{name:'rom.zip'}]})]]},
  cloud_scans:{columns:['id','owner','created','json'],rows:[]},
 }};
 try{
  assert.equal((await call('export',{},'wrong')).status,403);
  assert.equal((await call('export')).status,409);
  assert.equal((await call('import',{snapshot:{...snapshot,bot:'onedrive'}})).status,409);
  const invalid=structuredClone(snapshot);invalid.tables.cloud_scans.columns=['invalid'];
  assert.equal((await call('import',{snapshot:invalid})).status,409);
  assert.equal((await call('import',{snapshot})).status,200); // failed import rolled back all tables
  assert.equal((await status()).status,200);
  assert.deepEqual(await (await call('export')).json(),snapshot);
  assert.equal((await call('import',{snapshot})).status,409);
  const update=await mf.dispatchFetch('https://test/telegram/payload',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'hook','Content-Type':'application/json'},body:JSON.stringify({update_id:124,message:{from:{id:1},chat:{id:1,type:'private'},text:'/status'}})});
  assert.equal(update.status,503);
  const health=await (await mf.dispatchFetch('https://test/health')).json();
  assert.deepEqual(health.controllers,{payload:'paused'});
  assert.equal((await mf.dispatchFetch('https://test/0:/unknown/rom.zip')).status,404);
  await call('resume');assert.equal((await (await status()).json()).frozen,false);
  await call('freeze');assert.equal((await (await status()).json()).frozen,true);
 }finally{await mf.dispose();}
});

test('the copy host forwards only legacy payload completion callbacks without opening payload state',async()=>{
 const bundle=await build({entryPoints:[new URL('../src/index.mjs',import.meta.url).pathname.replace(/^\/(\w:)/,'$1')],bundle:true,format:'esm',write:false,external:['cloudflare:workers']});
 const calls=[];
 const mf=new Miniflare({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-08-01',durableObjects:{BOT_STATE:{className:'BotState',useSQLite:true}},bindings:{BOTS_CONFIG:JSON.stringify({onedrive:{host_key:'od-host'}}),LEGACY_PAYLOAD_ORIGIN:'https://telegram-payload-bot.nothingsvn-payload.workers.dev'},outboundService:async request=>{
  calls.push({url:request.url,auth:request.headers.get('Authorization'),body:await request.json()});return Response.json({accepted:true});
 }});
 try{
  const response=await mf.dispatchFetch('https://old/api/payload/result',{method:'POST',headers:{Authorization:'Bearer existing-bot-key','Content-Type':'application/json'},body:JSON.stringify({id:'0123456789ab'})});
  assert.equal(response.status,200);
  assert.deepEqual(calls,[{url:'https://telegram-payload-bot.nothingsvn-payload.workers.dev/api/payload/result',auth:'Bearer existing-bot-key',body:{id:'0123456789ab'}}]);
  assert.equal((await mf.dispatchFetch('https://old/api/payload/audit')).status,404);
  assert.equal((await mf.dispatchFetch('https://old/telegram/payload',{method:'POST',body:'{}'})).status,404);
 }finally{await mf.dispose();}
});
