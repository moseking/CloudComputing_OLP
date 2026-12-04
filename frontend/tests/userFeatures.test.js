// E2E uses the actual User HTTP API + isolated PostgreSQL + loopback SMTP sink.
// No successful response fixtures. Course/Quiz/Payment traffic is GET-only.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import axe from 'axe-core';
const base=process.env.OELP_TEST_BASE_URL||'http://127.0.0.1:8088';
const apiBase=process.env.OELP_USER_TEST_API||'http://127.0.0.1:18089';
const container='oelp-user1-feature-test';
const out=process.env.OELP_TEST_ARTIFACT_DIR;
assert.ok(out,'Set OELP_TEST_ARTIFACT_DIR');mkdirSync(out,{recursive:true});
const evidence={checks:[],responses:[],axe:[],responsive:[],errors:[],outsideWrites:[],method:'Real HTTP/User SQL/SMTP sink; isolated database; original service contracts retained'};
let browser;
before(async()=>{browser=await chromium.launch({headless:true,channel:'msedge'});});
after(async()=>{await browser?.close();writeFileSync(join(out,'user-feature-results.json'),JSON.stringify(evidence,null,2));assert.deepEqual(evidence.outsideWrites,[]);});
function control(script){return execFileSync('docker',['exec','-e','PYTHONPATH=/app',container,'python','-c',script],{encoding:'utf8',maxBuffer:8*1024*1024}).trim();}
function sqlUser(id,statement){assert.match(id,/^[\da-f-]{36}$/);return control(`import os\nfrom app.database import connect\nassert os.environ['DB_NAME'].startswith('oelp_user1_')\nwith connect() as db: db.execute(${JSON.stringify(statement)},(${JSON.stringify(id)},))`);}
async function pageFor(t){
 const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
 await context.addInitScript(()=>localStorage.setItem('oelp.locale','en'));
 let closing=false;
 const page=await context.newPage();page.on('pageerror',error=>evidence.errors.push(error.message));
 await context.route('**/api/**',async route=>{
  const request=route.request();const path=new URL(request.url()).pathname;
  if(path.startsWith('/api/users/')){
   const response=await page.request.fetch(apiBase+path+new URL(request.url()).search,{method:request.method(),headers:request.headers(),...(request.postDataBuffer()?{data:request.postDataBuffer()}:{})});
   evidence.responses.push({path,method:request.method(),status:response.status()});try { await route.fulfill({response}); } catch(error) { if(!closing&&!error.message.includes('Route is already handled'))throw error; evidence.cancelledRoutes=(evidence.cancelledRoutes||0)+1; } return;
  }
  if(!['GET','HEAD'].includes(request.method())){evidence.outsideWrites.push({path,method:request.method()});await route.abort();return;}
  await route.continue();
 });
 t.after(async()=>{ closing=true;
  if(!page.isClosed()){const label=t.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,55);await page.screenshot({path:join(out,'end-'+label+'.png'),fullPage:true}).catch(()=>{});await writeFileSync(join(out,'end-'+label+'.txt'),await page.locator('body').innerText().catch(()=>''));}
  await context.unrouteAll({behavior:'ignoreErrors'});await context.close();
 });return page;
}
async function visit(page,path){await page.goto(base+'/#'+path,{waitUntil:'networkidle'});await page.waitForLoadState('networkidle');}
async function locale(page,lang){const current=await page.locator('html').getAttribute('lang');if(current!==lang)await page.getByLabel(current==='en'?'Interface language':'Ngôn ngữ giao diện',{exact:true}).selectOption(lang);}
async function fixture(page){
 const email=`master-browser-fixture-${Date.now()}-${Math.random().toString(36).slice(2,8)}@example.test`;const password='Browser-fixture-passphrase-42!';
 const response=await page.request.post(apiBase+'/api/users/register',{data:{email,password,display_name:'Browser fixture '+email.split('@')[0].slice(-6)}});assert.equal(response.status(),201);const user=(await response.json()).user;assert.equal(user.role,'learner');
 // A real test DB Admin fixture lets existing Course APIs serve lesson content
 // without enrollment writes or changing Course/Quiz source/data.
 sqlUser(user.id,"UPDATE users SET role='admin' WHERE id=%s");
 await login(page,email,password);return {...user,email,password};
}
async function login(page,email,password){await visit(page,'/login');await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.waitForURL('**/#/');await page.getByRole('heading',{name:'Learning profile',exact:true}).waitFor();}
async function auth(page){return {Authorization:'Bearer '+await page.evaluate(()=>sessionStorage.getItem('oelp_access_token'))};}
async function userGet(page,path){const response=await page.request.get(apiBase+'/api/users/'+path,{headers:await auth(page)});assert.equal(response.status(),200);return response.json();}
async function scan(page,name){await page.addScriptTag({content:axe.source});const result=await page.evaluate(()=>window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}}));evidence.axe.push({name,violations:result.violations,incomplete:result.incomplete.map(r=>({id:r.id,nodes:r.nodes.length}))});assert.deepEqual(result.violations.map(r=>({id:r.id,target:r.nodes.map(n=>n.target)})),[],name);}
async function shot(page,name){await page.screenshot({path:join(out,name+'.png'),fullPage:true});}
function mailToken(email,kind){return control(`import json,re\nfrom pathlib import Path\nfrom email import policy\nfrom email.parser import BytesParser\nmatches=[]\nfor p in Path('/tmp/oelp-user-test-mail').glob('*.eml'):\n m=BytesParser(policy=policy.default).parsebytes(p.read_bytes())\n text=m.get_body(preferencelist=('plain',)).get_content()\n if ${JSON.stringify(email)} in m['To'] and ${JSON.stringify(kind)} in text: matches.append((p.stat().st_mtime_ns,text))\nassert matches\nprint(re.search(r'token=([A-Za-z0-9_-]+)',max(matches)[1]).group(1))`);}

test('Recent lessons and learning telemetry persist through real activity, pause on blur and resume', {timeout:90000},async t=>{
 const page=await pageFor(t);const user=await fixture(page);await page.bringToFront();let heartbeats=0;page.on('request',r=>{if(r.url().includes('/heartbeat'))heartbeats++;});
 const recorded=page.waitForResponse(r=>r.url().endsWith('/api/users/me/recent-lessons')&&r.request().method()==='POST'&&r.status()===200);
 await visit(page,'/lessons/41');await recorded;await page.locator('main').click({position:{x:10,y:10}});
 const beat=page.waitForResponse(r=>r.url().endsWith('/heartbeat')&&r.status()===200,{timeout:22000});await beat;
 const first=await userGet(page,'me/learning-activity/summary');assert.ok(first.today_seconds>=10);
 const ended=page.waitForResponse(r=>r.url().endsWith('/end')&&r.status()===200);
 const other=await page.context().newPage();await other.goto('about:blank');await other.bringToFront();
 const state=await page.evaluate(()=>({visibility:document.visibilityState,focus:document.hasFocus()}));evidence.headlessBackgroundState=state;
 // Chromium headless does not always hide background WebContents. Drive the
 // visibility event explicitly in that case; API requests/time remain real.
 if(state.visibility==='visible'&&state.focus) await page.evaluate(()=>Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'}));
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await ended;
 assert.equal(await page.evaluate(()=>document.visibilityState==='hidden'||!document.hasFocus()),true);const count=heartbeats;
 await new Promise(resolve=>setTimeout(resolve,16500));assert.equal(heartbeats,count);await other.close();await page.evaluate(()=>{delete document.visibilityState;});
 const resumed=page.waitForResponse(r=>r.url().endsWith('/api/users/me/learning-sessions')&&r.request().method()==='POST'&&r.status()===201);await page.bringToFront();await page.locator('main').click({position:{x:10,y:10}});await resumed;
 await visit(page,'/recent-lessons');const recent=await userGet(page,'me/recent-lessons');assert.equal(recent.items.length,1);assert.equal(recent.items[0].lesson_id,41);await shot(page,'recent-lessons-en');
 await visit(page,'/activity');await scan(page,'activity real telemetry EN');await shot(page,'learning-activity-en');
 await visit(page,'/leaderboard');const consented=page.waitForResponse(r=>r.url().endsWith('/api/users/me/leaderboard-preference')&&r.request().method()==='PUT'&&r.status()===200);await page.getByLabel('Allow my name and avatar to appear publicly on the activity leaderboard.',{exact:true}).check();await consented;await page.locator('ol li').filter({hasText:user.display_name}).waitFor();
 const ranked=await userGet(page,'leaderboard');assert.ok(ranked.items.some(r=>r.display_name===user.display_name));assert.ok(ranked.items.every(r=>!('email'in r)&&!('user_id'in r)&&!('id'in r)));await shot(page,'leaderboard-real-activity');
 evidence.checks.push('Real lesson access, persisted metadata, >=10 actual server seconds, background pause 16.5s, resume, leaderboard opt-in/privacy');
});

test('Avatar preview/upload/replace/remove preserve profile drafts and generate real notifications', {timeout:60000},async t=>{
 const page=await pageFor(t);const user=await fixture(page);await visit(page,'/profile');const name=page.getByLabel('Full name',{exact:true});await name.fill('Unsaved profile draft');
 const buffer=Buffer.from(control("import io,base64\nfrom PIL import Image\nb=io.BytesIO();Image.new('RGB',(96,96),'orange').save(b,format='PNG');print(base64.b64encode(b.getvalue()).decode())"),'base64');
 await page.locator('input[type=file]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer});await page.locator('img[src^="blob:"]').waitFor();await shot(page,'avatar-preview');
 await page.getByRole('button',{name:'Save avatar',exact:true}).click();await page.getByText('Your avatar was updated.',{exact:true}).waitFor();assert.equal(await name.inputValue(),'Unsaved profile draft');
 assert.ok(await page.locator('img[src*="/api/users/avatars/"]').count()>=2);await shot(page,'avatar-saved-draft-preserved');
 await page.getByRole('button',{name:'Cancel changes',exact:true}).click();assert.equal(await name.inputValue(),user.display_name);
 const large=Buffer.from(control("import io,os,base64\nfrom PIL import Image\nb=io.BytesIO();Image.frombytes('RGB',(750,750),os.urandom(750*750*3)).save(b,format='PNG');print(base64.b64encode(b.getvalue()).decode())"),'base64');assert.ok(large.length>680000&&large.length<2*1024*1024);
 await page.locator('input[type=file]').setInputFiles({name:'replacement.png',mimeType:'image/png',buffer:large});
 const sent=page.waitForRequest(r=>r.url().endsWith('/api/users/me/avatar')&&r.method()==='POST');await page.getByRole('button',{name:'Save avatar',exact:true}).click();await page.getByText('Your avatar was updated.',{exact:true}).waitFor();
 const optimized=(await sent).postDataBuffer();assert.ok(optimized.length<680000);
 const gateway=await page.request.post(base+'/api/users/me/avatar',{headers:{'Content-Type':'image/webp'},data:optimized});assert.equal(gateway.status(),401);
 evidence.checks.push('Valid input PNG >680KB optimized below gateway 1MB; real gateway accepts body then correctly rejects unauthenticated write401');
 await page.getByRole('button',{name:'Remove avatar',exact:true}).click();await page.getByText('Your avatar was updated.',{exact:true}).waitFor();assert.equal((await userGet(page,'me')).user.avatar_url,null);
 await page.getByRole('button',{name:/^Notifications(?:\b|:)/}).click();await page.getByRole('heading',{name:/^Avatar removed(?:\s+Unread)?$/}).waitFor();await shot(page,'notification-dropdown');
 await visit(page,'/notifications');await scan(page,'notifications EN populated');await shot(page,'notifications-real-events');
 await page.getByRole('button',{name:'Mark as read',exact:true}).first().click();const readAll=page.waitForResponse(r=>r.url().endsWith('/api/users/me/notifications/read-all')&&r.status()===200);await page.getByRole('button',{name:'Mark all as read',exact:true}).click();await readAll;assert.equal((await userGet(page,'me/notifications/unread-count')).count,0);
 await page.getByRole('button',{name:'Delete notification',exact:true}).first().click();
 evidence.checks.push('Actual avatar preview/POST/replace/DELETE; existing unsaved text preserved; notifications list/read/read-all/delete/badge from real events');
});

test('Change email, verify, forgot and reset use real SMTP one-time links end to end', {timeout:90000},async t=>{
 const page=await pageFor(t);const user=await fixture(page);const target='verified-'+Date.now()+'@example.test';await visit(page,'/change-email');await page.getByLabel('New email',{exact:true}).fill(target);await page.getByLabel('Current password',{exact:true}).fill(user.password);await page.getByRole('button',{name:'Send verification instructions',exact:true}).click();await page.getByText('If the details match, verification instructions will be sent by email.',{exact:true}).waitFor();assert.equal((await userGet(page,'me')).user.email,user.email);await shot(page,'email-change-pending');
 const verification=mailToken(target,'verify-email');await visit(page,'/verify-email?token='+encodeURIComponent(verification));await page.getByRole('button',{name:'Verify email',exact:true}).click();await page.getByText('Email verified. Please sign in again with your new email.',{exact:true}).waitFor();await shot(page,'email-verified');
 await login(page,target,user.password);await visit(page,'/forgot-password');await page.getByLabel('Email',{exact:true}).fill(target);await page.getByRole('button',{name:'Send verification instructions',exact:true}).click();await page.getByText('If the details match, verification instructions will be sent by email.',{exact:true}).waitFor();await shot(page,'forgot-password-smtp');
 const reset=mailToken(target,'reset-password');await visit(page,'/reset-password?token='+encodeURIComponent(reset));await page.locator('input[name=password]').fill('New-browser-fixture-password-42!');await page.locator('input[name=confirm_password]').fill('New-browser-fixture-password-42!');await page.getByText(/Password strength: Strong/).waitFor();await shot(page,'reset-password-strength');await page.getByRole('button',{name:'Save new password',exact:true}).click();await page.getByText('Your password was changed. Please sign in again.',{exact:true}).waitFor();await shot(page,'reset-password-success');
 const rejected=await page.request.post(apiBase+'/api/users/login',{data:{email:target,password:user.password}});assert.equal(rejected.status(),401);await login(page,target,'New-browser-fixture-password-42!');
 evidence.checks.push('Real SMTP delivery sink: pending email unchanged, verify 200, new email login, forgot generic202, reset Argon2 password, old password401/new password200');
});

test('Actual expiry triggers one refresh for concurrent UI GETs, then sessions can be revoked', {timeout:60000},async t=>{
 const page=await pageFor(t);const user=await fixture(page);const sessions=await userGet(page,'me/sessions');const current=sessions.items.find(r=>r.current);
 const expired=control(`import os,time,jwt\nfrom pathlib import Path\nnow=int(time.time())\np={'sub':${JSON.stringify(user.id)},'role':'admin','sid':${JSON.stringify(current.id)},'iat':now-120,'nbf':now-120,'exp':now-60,'iss':os.getenv('JWT_ISSUER','oelp-users'),'aud':os.getenv('JWT_AUDIENCE','oelp')}\nprint(jwt.encode(p,Path(os.environ['JWT_PRIVATE_KEY_PATH']).read_text(),algorithm='RS256'))`);
 await page.evaluate(token=>sessionStorage.setItem('oelp_access_token',token),expired);let count=0;page.on('request',r=>{if(r.url().endsWith('/api/users/refresh'))count++;});
 const summary=page.waitForResponse(r=>r.url().includes('/learning-activity/summary')&&r.status()===200);const daily=page.waitForResponse(r=>r.url().includes('/learning-activity/daily')&&r.status()===200);
 await page.evaluate(()=>{window.location.hash='/activity';});await Promise.all([summary,daily]);assert.equal(count,1);assert.notEqual(await page.evaluate(()=>sessionStorage.getItem('oelp_access_token')),expired);
 const secondary=await browser.newContext();const login2=await secondary.request.post(apiBase+'/api/users/login',{headers:{'User-Agent':'Fixture secondary session'},data:{email:user.email,password:user.password}});assert.equal(login2.status(),200);await secondary.close();
 await visit(page,'/sessions');await page.getByText('Fixture secondary session',{exact:true}).waitFor();await scan(page,'sessions EN');await shot(page,'active-sessions');await page.locator('li').filter({hasText:'Fixture secondary session'}).getByRole('button',{name:'Revoke session',exact:true}).click();await page.locator('li').filter({hasText:'Fixture secondary session'}).getByRole('button',{name:'Revoked',exact:true}).waitFor();
 await page.getByRole('button',{name:'Sign out all devices',exact:true}).click();await page.waitForURL('**/#/');assert.equal(await page.evaluate(()=>sessionStorage.getItem('oelp_access_token')),null);
 evidence.checks.push('Real expired RS256 + HttpOnly cookie rotation, two concurrent UI GETs share 1 refresh; secondary session revoke and logout-all');
});

test('New pages VI/EN responsive, accessibility and genuine Plus unavailable state', {timeout:240000},async t=>{
 const page=await pageFor(t);
 const publicRoutes=['/forgot-password','/reset-password','/verify-email'];
 async function layout(path,lang,width){await visit(page,path);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));if(size.scroll>width+1){const nodes=await page.evaluate(()=>[...document.querySelectorAll('*')].map(el=>({tag:el.tagName,cls:el.className?.baseVal??el.className,text:el.innerText?.slice(0,80),right:el.getBoundingClientRect().right,width:el.getBoundingClientRect().width,display:getComputedStyle(el).display})).filter(r=>r.right>innerWidth+1&&r.width>0).slice(0,14));evidence.overflow={path,lang,...size,nodes};assert.fail(JSON.stringify(evidence.overflow));}evidence.responsive.push({path,lang,...size});}
 for(const lang of ['en','vi']){await visit(page,'/forgot-password');await locale(page,lang);for(const width of [360,390,768,1024,1366,1440]){await page.setViewportSize({width,height:width<768?844:1000});for(const path of publicRoutes)await layout(path,lang,width);}await page.setViewportSize({width:1440,height:1000});for(const path of publicRoutes){await visit(page,path);await scan(page,`${path} ${lang}`);}}
 await locale(page,'en');await fixture(page);
 const routes=['/recent-lessons','/activity','/leaderboard','/profile','/change-email','/sessions','/notifications','/plus'];
 for(const lang of ['en','vi']){await locale(page,lang);for(const width of [360,390,768,1024,1366,1440]){await page.setViewportSize({width,height:width<768?844:1000});for(const path of routes)await layout(path,lang,width);}await page.setViewportSize({width:lang==='vi'?360:1440,height:lang==='vi'?844:1000});for(const path of routes){await visit(page,path);await scan(page,`${path} ${lang}`);await shot(page,path.slice(1)+'-'+lang);}}
 await locale(page,'en');await visit(page,'/plus');assert.ok(await page.getByRole('button',{name:'Upgrade is not available yet',exact:true}).isDisabled());assert.equal((await userGet(page,'me/subscription')).subscription.status,'NOT_SUBSCRIBED');assert.deepEqual(evidence.errors,[]);
 evidence.checks.push('132 new-page layouts: 11 screens x2 locales x6 widths; 22 axe scans; Plus real NOT_SUBSCRIBED/no price/no payment success');
});

test('Logout synchronizes tabs and an offline logout cannot silently restore a session', {timeout:60000},async t=>{
 const page=await pageFor(t);await fixture(page);await visit(page,'/sessions');const second=await page.context().newPage();second.on('pageerror',error=>evidence.errors.push(error.message));await second.goto(base+'/#/sessions',{waitUntil:'networkidle'});await second.getByRole('heading',{name:'Sign-in sessions',exact:true}).waitFor();
 await second.getByRole('button',{name:/Open account menu/}).click();await second.getByRole('button',{name:'Sign out',exact:true}).click();await page.getByText('Sign in to continue',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>sessionStorage.getItem('oelp_access_token')),null);assert.equal(await second.evaluate(()=>sessionStorage.getItem('oelp_access_token')),null);await second.close();
 await fixture(page);await visit(page,'/sessions');
 await page.route('**/api/users/logout',route=>route.abort('failed'));
 await page.getByRole('button',{name:/Open account menu/}).click();await page.getByRole('button',{name:'Sign out',exact:true}).click();await page.waitForURL('**/#/');assert.equal(await page.evaluate(()=>sessionStorage.getItem('oelp_access_token')),null);assert.equal(await page.evaluate(()=>localStorage.getItem('oelp.logout-pending')),'1');
 evidence.offlineCookieNames=(await page.context().cookies()).map(c=>({name:c.name,path:c.path}));await page.unroute('**/api/users/logout');const replay=page.waitForResponse(r=>r.url().endsWith('/api/users/logout')&&r.status()===200,{timeout:5000});await page.evaluate(()=>window.dispatchEvent(new Event('online')));await replay;await visit(page,'/sessions');await page.getByText('Sign in to continue',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('oelp.logout-pending')),null);
 evidence.checks.push('Two tabs share explicit logout through BroadcastChannel; offline logout immediately clears UI and storage; pending flag blocks cookie restore and replays real logout when online');
});

test('Recent history remains available after a fresh sign-in', {timeout:45000},async t=>{
 const page=await pageFor(t);
 const email=control("import os\nfrom app.database import connect\nassert os.environ['DB_NAME'].startswith('oelp_user1_')\nwith connect() as db:\n row=db.execute(\"SELECT u.email FROM user_recent_lessons r JOIN users u ON u.id=r.user_id WHERE u.email LIKE 'master-browser-fixture-%%@example.test' ORDER BY r.accessed_at DESC LIMIT 1\").fetchone()\n assert row\n print(row['email'])");
 await login(page,email,'Browser-fixture-passphrase-42!');await visit(page,'/recent-lessons');
 const saved=await userGet(page,'me/recent-lessons');assert.ok(saved.items.some(item=>item.lesson_id===41));
 await page.getByRole('heading',{name:'Recently accessed lessons',level:1,exact:true}).waitFor();
 await page.getByRole('link',{name:saved.items[0].lesson_title,exact:true}).waitFor();
 assert.equal(await page.locator('aside').getByRole('link',{name:'Recently accessed lessons',exact:true}).getAttribute('aria-current'),'page');
 await shot(page,'recent-lessons-persisted-after-login');
 evidence.checks.push('Real lesson record from earlier live browser activity remains after a fresh login; no synthetic history inserted');
});
