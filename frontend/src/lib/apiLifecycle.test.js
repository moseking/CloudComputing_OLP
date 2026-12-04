// Transport-level unit fixtures only. Real SQL/SMTP/browser evidence is separate.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { api, saveToken, readToken, refreshAccessToken, markLogout, logoutPending, logoutSession } from '../api/client.js';
const values=new Map();const events=[];
const token=(sub='fixture',exp=Date.now()/1000+3600)=>'header.'+Buffer.from(JSON.stringify({sub,role:'learner',exp})).toString('base64url')+'.unit-signature';
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
beforeEach(()=>{
  globalThis.sessionStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  globalThis.localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  globalThis.document={cookie:'oelp_csrf=unit-csrf'};
  globalThis.window={dispatchEvent:event=>events.push(event.type)};
  Object.defineProperty(globalThis,'navigator',{value:{},configurable:true});values.clear();events.length=0;
});
test('single-flight shares one refresh across concurrent requests',async()=>{
  saveToken(token('fixture',1));let refreshes=0;let gets=0;
  globalThis.fetch=async(url,options)=>{if(url.endsWith('/refresh')){refreshes++;assert.equal(options.headers['X-CSRF-Token'],'unit-csrf');await new Promise(r=>setTimeout(r,20));return response({access_token:token()});}gets++;return response({ok:true});};
  await Promise.all([api('/api/users/me'),api('/api/users/me/notifications')]);assert.equal(refreshes,1);assert.equal(gets,2);
});
test('a definitive 401 refreshes once and retries the original request at most once',async()=>{
  saveToken(token());let refreshes=0;let gets=0;
  globalThis.fetch=async url=>url.endsWith('/refresh')?(refreshes++,response({access_token:token()})):(gets++,response({error:{code:'invalid_token'}},401));
  await assert.rejects(api('/api/users/me'));assert.equal(refreshes,1);assert.equal(gets,2);assert.equal(readToken(),null);assert.ok(events.includes('oelp:unauthorized'));
});
test('refresh network errors and 5xx preserve the current access token',async()=>{
  for(const mode of ['network','503']){
    const current=token('fixture',1);saveToken(current);globalThis.fetch=async()=>{if(mode==='network')throw new TypeError('unit network fault');return response({error:{}},503);};
    await assert.rejects(api('/api/users/me'));assert.equal(readToken(),current);
  }
});
test('login failure is not misinterpreted as an expired authenticated session',async()=>{
  const current=token();saveToken(current);let requests=0;globalThis.fetch=async()=>{requests++;return response({error:{code:'invalid_credentials'}},401);};
  await assert.rejects(api('/api/users/login',{method:'POST',body:{email:'fixture@example.test',password:'wrong'}}));assert.equal(requests,1);assert.equal(readToken(),current);
});
test('logout or another identity change prevents an in-flight refresh resurrecting a session',async()=>{
  saveToken(token());let release;globalThis.fetch=()=>new Promise(resolve=>{release=()=>resolve(response({access_token:token()}));});
  const pending=refreshAccessToken();await new Promise(r=>setTimeout(r,0));saveToken(null);release();await assert.rejects(pending,{name:'AbortError'});assert.equal(readToken(),null);
});
test('account change during refresh never retries a pending profile mutation for the new identity',async()=>{
  saveToken(token('previous',1));let writes=0;globalThis.fetch=async url=>url.endsWith('/refresh')?response({access_token:token('different')}):(writes++,response({ok:true}));
  await assert.rejects(api('/api/users/me',{method:'PUT',body:{display_name:'Previous account draft'}}),{name:'AbortError'});assert.equal(writes,0);assert.ok(events.includes('oelp:identity-changed'));
});

test('offline logout marker is non-secret and cleared only after successful server logout',async()=>{
  markLogout(true);assert.equal(logoutPending(),true);globalThis.fetch=async()=>{throw new TypeError('unit offline');};
  await assert.rejects(logoutSession());assert.equal(logoutPending(),true);
  globalThis.fetch=async()=>response({logged_out:true});await logoutSession();assert.equal(logoutPending(),false);
});
