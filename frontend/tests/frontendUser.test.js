// Requires an explicit running demo API and an existing Admin account. All business requests are read-only.
// OELP_TEST_BASE_URL, OELP_TEST_ENV_FILE (ignored local env), OELP_BROWSER_CHANNEL, OELP_TEST_ARTIFACT_DIR.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import axe from 'axe-core';

const base = process.env.OELP_TEST_BASE_URL;
assert.ok(base, 'Set OELP_TEST_BASE_URL to a real running application.');
const values = process.env.OELP_TEST_ENV_FILE ? Object.fromEntries(readFileSync(process.env.OELP_TEST_ENV_FILE, 'utf8').split(/\r?\n/).filter(l => l.includes('=') && !l.startsWith('#')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) : process.env;
assert.ok(values.DEMO_ADMIN_EMAIL && values.DEMO_ADMIN_PASSWORD, 'Existing demo Admin credentials are required.');
const out = process.env.OELP_TEST_ARTIFACT_DIR || join(tmpdir(), 'oelp-frontend-regression');
mkdirSync(out, { recursive: true });
const evidence = { base, checks: [], faults: [], axe: [], responsive: [], errors: [], unexpectedWrites: [], noBusinessWrites: true };
let browser;
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.OELP_BROWSER_CHANNEL ? { channel: process.env.OELP_BROWSER_CHANNEL } : {}) }); });
after(async () => { await browser?.close(); writeFileSync(join(out, 'frontend-user-results.json'), JSON.stringify(evidence, null, 2)); assert.deepEqual(evidence.unexpectedWrites, [], 'No test may submit a profile, enrollment, quiz or payment write.'); });

async function pageFor(t) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => localStorage.setItem('oelp.locale', 'en'));
  await context.route('**/api/**', async route => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    // Legacy read-only regression deliberately blocks new telemetry persistence
    // for existing demo identities. Dedicated feature tests exercise real writes.
    if (request.method() === 'POST' && (endpoint === '/api/users/me/recent-lessons' || endpoint.startsWith('/api/users/me/learning-sessions'))) {
      evidence.blockedTelemetry = (evidence.blockedTelemetry || 0) + 1;
      await route.abort('blockedbyclient'); return;
    }
    if (!['GET', 'HEAD'].includes(request.method()) && !['/api/users/login','/api/users/refresh','/api/users/logout'].includes(new URL(request.url()).pathname)) { evidence.unexpectedWrites.push({ method: request.method(), path: new URL(request.url()).pathname }); await route.abort('blockedbyclient'); return; }
    await route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', error => evidence.errors.push(error.message));
  t.after(async () => { await context.close(); });
  return page;
}
async function visit(page, path) { await page.goto(base + '/#' + path, { waitUntil: 'networkidle' }); await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); await page.waitForLoadState('networkidle'); }
async function setLocale(page, language) {
  const current = await page.locator('html').getAttribute('lang');
  if (current !== language) await page.getByLabel(current === 'en' ? 'Interface language' : 'Ngôn ngữ giao diện', { exact: true }).selectOption(language);
}
async function authenticate(page) {
  await visit(page, '/login');
  await page.getByLabel('Email', { exact: true }).fill(values.DEMO_ADMIN_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(values.DEMO_ADMIN_PASSWORD);
  const loginResponse = page.waitForResponse(response => response.url().endsWith('/api/users/login') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const response = await loginResponse;
  assert.equal(response.status(), 200);
  const data = await response.json();
  await page.waitForURL('**/#/');
  await page.getByRole('heading', { name: 'Learning profile', exact: true }).waitFor();
  return data;
}
async function loadAuthenticated(page, path = '/profile') { const data = await authenticate(page); await visit(page, path); await page.reload({ waitUntil: 'networkidle' }); return data; }
async function scan(page, name) {
  await page.addScriptTag({ content: axe.source });
  const result = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
  evidence.axe.push({ name, violations: result.violations, incomplete: result.incomplete.map(r => ({ id: r.id, nodes: r.nodes.length })) });
  assert.deepEqual(result.violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) })), [], name);
}

for (const mode of ['network', 'timeout', '503']) {
  test(`FU-01: ${mode} keeps the token, hides protected content and recovers against the real API`, { timeout: 45000 }, async t => {
    const page = await pageFor(t);
    const auth = await authenticate(page);
    await visit(page, '/profile');
    await page.route('**/api/users/me', async route => {
      if (mode === 'network') return route.abort('failed');
      if (mode === '503') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'database_unavailable', message: 'Temporary service failure injected by the regression test.' } }) });
      // Exercise the application's real 15-second AbortSignal.timeout, not a shortened timer.
      await new Promise(resolve => setTimeout(resolve, 17000));
      await route.continue().catch(() => {});
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Unable to verify your session', exact: true }).waitFor({ timeout: 22000 });
    assert.ok(await page.evaluate(token => sessionStorage.getItem('oelp_access_token') === token, auth.access_token));
    assert.equal(await page.getByRole('textbox', { name: 'Full name', exact: true }).count(), 0);
    assert.equal(await page.getByRole('link', { name: 'Content management', exact: true }).count(), 0);
    if (mode === 'timeout') await page.getByRole('alert').filter({ hasText: 'timed out' }).waitFor();
    await scan(page, `bootstrap error ${mode}`);
    await setLocale(page, 'vi');
    await page.getByRole('heading', { name: 'Không thể xác minh phiên đăng nhập', exact: true }).waitFor();
    await setLocale(page, 'en');
    await page.screenshot({ path: join(out, `bootstrap-${mode}.png`), fullPage: true });
    await page.unroute('**/api/users/me');
    const actual = page.waitForResponse(r => r.url().endsWith('/api/users/me') && r.status() === 200);
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await actual;
    await page.getByLabel('Full name', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Full name', { exact: true }).inputValue(), auth.user.display_name);
    assert.ok(await page.evaluate(token => sessionStorage.getItem('oelp_access_token') === token, auth.access_token));
    evidence.faults.push({ mode, injected: true, fabricatedSuccess: false, recoveryStatus: 200, tokenPreserved: true, protectedContentHidden: true });
    evidence.checks.push(`FU-01 ${mode}: real profile recovered`);
  });
}
test('FU-01: actual backend 401 clears invalid or expired credentials', async t => {
  const page = await pageFor(t);
  for (const token of ['invalid-audit-token', process.env.OELP_TEST_EXPIRED_TOKEN].filter(Boolean)) {
    await visit(page, '/profile');
    await page.evaluate(token => sessionStorage.setItem('oelp_access_token', token), token);
    const denied = page.waitForResponse(r => r.url().endsWith('/api/users/me') && r.status() === 401);
    await page.reload({ waitUntil: 'networkidle' });
    await denied;
    assert.ok(await page.evaluate(() => sessionStorage.getItem('oelp_access_token') === null));
    await page.getByText('Sign in to continue', { exact: true }).waitFor();
    await page.getByText('Your session is no longer valid. Please sign in again.',{exact:true}).waitFor();
    await setLocale(page,'vi'); await page.getByText('Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.',{exact:true}).waitFor(); await setLocale(page,'en');
    assert.equal(await page.getByRole('heading', { name: 'Unable to verify your session', exact: true }).count(), 0);
  }
  evidence.checks.push(`FU-01 real 401 (${process.env.OELP_TEST_EXPIRED_TOKEN ? 'invalid and expired RS256' : 'invalid token'})`);
});

test('FU-03: lesson tabs implement arrows, Home/End, roving tabIndex and valid panel links', async t => {
  const page = await pageFor(t); await loadAuthenticated(page, '/lessons/41');
  const tabs = page.getByRole('tab'); await tabs.first().focus();
  for (const [key, index] of [['ArrowRight', 1], ['ArrowLeft', 0], ['ArrowLeft', 3], ['ArrowRight', 0], ['End', 3], ['Home', 0]]) {
    await page.keyboard.press(key);
    const state = await tabs.evaluateAll(nodes => ({ focused: nodes.findIndex(n => n === document.activeElement), selected: nodes.findIndex(n => n.getAttribute('aria-selected') === 'true'), indexes: nodes.map(n => n.tabIndex), controls: nodes.map(n => Boolean(document.getElementById(n.getAttribute('aria-controls')))) }));
    assert.equal(state.focused, index); assert.equal(state.selected, index);
    assert.deepEqual(state.indexes, state.indexes.map((_, i) => i === index ? 0 : -1));
    assert.ok(state.controls.every(Boolean));
    assert.equal(await page.getByRole('tabpanel').getAttribute('aria-labelledby'), await tabs.nth(index).getAttribute('id'));
  }
  await page.keyboard.press('Tab');
  assert.ok(await page.getByRole('tabpanel').evaluate(element => element === document.activeElement));
  evidence.checks.push('FU-03: keyboard, focus and aria links');
});
test('FU-05: password visibility and accessible labels follow both languages', async t => {
  const page = await pageFor(t);
  for (const lang of ['vi', 'en']) {
    for (const path of ['/login', '/register']) {
      await visit(page, path); await setLocale(page, lang);
      for (const confirmation of path === '/register' ? [false, true] : [false]) {
        const show = lang === 'en' ? (confirmation ? 'Show confirmation password' : 'Show password') : (confirmation ? 'Hiện mật khẩu xác nhận' : 'Hiện mật khẩu');
        const hide = lang === 'en' ? (confirmation ? 'Hide confirmation password' : 'Hide password') : (confirmation ? 'Ẩn mật khẩu xác nhận' : 'Ẩn mật khẩu');
        const input = page.locator(`input[name="${confirmation ? 'confirm_password' : 'password'}"]`);
        await page.getByRole('button', { name: show, exact: true }).click(); assert.equal(await input.getAttribute('type'), 'text');
        await page.getByRole('button', { name: hide, exact: true }).click(); assert.equal(await input.getAttribute('type'), 'password');
      }
    }
  }
  evidence.checks.push('FU-05: VI/EN password and confirmation labels/actions');
});
test('FU-06: language catalog retries the real API and preserves unsaved profile fields', async t => {
  const page = await pageFor(t); await authenticate(page);
  await page.route('**/api/languages', route => route.abort('failed'));
  await visit(page, '/profile'); await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('alert').waitFor();
  await page.getByLabel('Full name', { exact: true }).fill('Unsaved profile name');
  await page.getByLabel('About you', { exact: true }).fill('Unsaved profile bio');
  await page.getByLabel('Self-assessed level', { exact: true }).selectOption('B2');
  await page.unroute('**/api/languages');
  const response = page.waitForResponse(r => r.url().endsWith('/api/languages') && r.status() === 200);
  await page.getByRole('button', { name: 'Retry', exact: true }).click(); await response;
  await page.getByLabel('Language preference', { exact: true }).selectOption('en');
  assert.equal(await page.getByLabel('Full name', { exact: true }).inputValue(), 'Unsaved profile name');
  assert.equal(await page.getByLabel('About you', { exact: true }).inputValue(), 'Unsaved profile bio');
  assert.equal(await page.getByLabel('Self-assessed level', { exact: true }).inputValue(), 'B2');
  await page.screenshot({ path: join(out, 'profile-retry-preserved.png'), fullPage: true });
  evidence.checks.push('FU-06: real 200 and unsaved form preserved; no PUT');
});
test('FU-02/FU-04: previous axe pages pass without suppressing rules', { timeout: 90000 }, async t => {
  const page = await pageFor(t);
  await visit(page, '/register'); await scan(page, 'register EN 1440');
  await visit(page, '/login');
  await page.getByLabel('Email', { exact: true }).fill(values.DEMO_ADMIN_EMAIL);
  await page.getByLabel('Password', { exact: true }).fill('deliberately-incorrect-audit-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.getByRole('alert').waitFor();
  await scan(page, 'login EN error 1440');
  await loadAuthenticated(page); await scan(page, 'profile EN 1440');
  await visit(page, '/courses'); await page.getByRole('searchbox', { name: 'Search courses', exact: true }).fill('no-real-course-matches-audit-84b4'); await scan(page, 'catalog EN empty 1440');
  await page.setViewportSize({ width: 360, height: 844 }); await setLocale(page, 'vi'); await visit(page, '/profile'); await scan(page, 'profile VI 360');
  await page.screenshot({ path: join(out, 'profile-vi-360.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 }); await setLocale(page, 'en'); await visit(page, '/lessons/41'); await scan(page, 'lesson EN theory 1440');
  evidence.checks.push('FU-02/FU-04: six original axe scan targets');
});
test('VI/EN responsive regression at six widths and reading UK/US playback', { timeout: 240000 }, async t => {
  const page = await pageFor(t);
  async function layout(path, lang, width) { await visit(page, path); const d = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth })); assert.ok(d.scroll <= width + 1, `${lang} ${path} ${width} overflow`); evidence.responsive.push({ path, lang, ...d }); }
  for (const lang of ['vi', 'en']) { await visit(page, '/'); await setLocale(page, lang); for (const width of [360, 390, 768, 1024, 1366, 1440]) { await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 }); for (const path of ['/', '/courses', '/courses/4', '/login', '/register']) await layout(path, lang, width); } }
  await loadAuthenticated(page);
  for (const lang of ['vi', 'en']) { await setLocale(page, lang); for (const width of [360, 390, 768, 1024, 1366, 1440]) { await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 }); for (const path of ['/', '/courses', '/courses/4', '/profile', '/my-learning', '/progress', '/learn', '/quizzes', '/lessons/41', '/quizzes/4', '/results', '/payments', '/admin']) await layout(path, lang, width); } }
  await page.setViewportSize({ width: 1440, height: 1000 }); await setLocale(page, 'en'); await visit(page, '/lessons/41'); await page.locator('audio').waitFor();
  for (const accent of ['uk', 'us']) { await page.getByLabel('Voice — Listen to the reading', { exact: true }).selectOption(accent); await page.locator('audio').evaluate(async audio => { audio.muted = true; await audio.play(); }); await page.waitForFunction(() => document.querySelector('audio').currentTime > 0); assert.ok((await page.locator('audio').evaluate(audio => audio.currentSrc)).endsWith(`-${accent}.mp3`)); await page.locator('audio').evaluate(audio => audio.pause()); }
  assert.deepEqual(evidence.errors, []); evidence.checks.push('216 responsive cases, real UK/US playback and no JS exceptions');
});

test('User 1: real login returns to a guarded destination and prevents double submission', async t => {
  const page=await pageFor(t); await visit(page,'/profile');
  await page.getByRole('link',{name:'Sign in',exact:true}).last().click();
  await page.getByLabel('Email',{exact:true}).fill(values.DEMO_ADMIN_EMAIL);
  await page.getByLabel('Password',{exact:true}).fill(values.DEMO_ADMIN_PASSWORD);
  let count=0;
  await page.route('**/api/users/login',async route=>{count++;await new Promise(resolve=>setTimeout(resolve,800));await route.continue();});
  await page.locator('form').evaluate(form=>{form.requestSubmit();form.requestSubmit();});
  await page.getByLabel('Full name',{exact:true}).waitFor();
  assert.equal(new URL(page.url()).hash,'#/profile');assert.equal(count,1);
  await page.screenshot({path:join(out,'profile-en-desktop.png'),fullPage:true});
  evidence.checks.push('Real UI login, safe returnTo and synchronous double-submit lock');
});

test('User 1: profile draft cancel, guarded navigation, dialog keyboard and beforeunload', async t=>{
  const page=await pageFor(t);const auth=await loadAuthenticated(page);
  const name=page.getByLabel('Full name',{exact:true});const save=page.getByRole('button',{name:'Save profile',exact:true});
  assert.ok(await save.isDisabled());
  await name.fill('Unsaved fixture draft');
  await page.getByText('You have unsaved changes.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;}),true);
  // Internal hash navigation must preserve the actual draft until confirmed.
  await page.locator('a[href="#/courses"]').first().click();
  const dialog=page.getByRole('dialog',{name:'Leave without saving?',exact:true});await dialog.waitFor();
  assert.equal(new URL(page.url()).hash,'#/profile');
  await scan(page,'profile unsaved dialog EN');
  for(let i=0;i<8;i++){await page.keyboard.press('Tab');assert.ok(await dialog.evaluate(d=>d.contains(document.activeElement)));}
  await page.screenshot({path:join(out,'profile-unsaved-dialog.png'),fullPage:true});
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.equal(await name.inputValue(),'Unsaved fixture draft');
  await page.getByRole('button',{name:'Cancel changes',exact:true}).click();assert.equal(await name.inputValue(),auth.user.display_name);assert.ok(await save.isDisabled());
  assert.equal(await page.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;}),false);
  await name.fill('Discard this draft');await page.locator('a[href="#/courses"]').first().click();
  await page.getByRole('button',{name:'Discard changes and leave',exact:true}).click();
  await page.waitForURL('**/#/courses');await page.waitForLoadState('networkidle');
  await visit(page,'/profile');assert.equal(await name.inputValue(),auth.user.display_name);
  evidence.checks.push('Controlled draft, cancel/reset, discard/stay, keyboard focus trap and unload warning; no profile PUT');
});

test('User 1: registration whitespace/confirmation validation and localized screens', async t=>{
  const page=await pageFor(t);
  for(const lang of ['en','vi']) {
    await visit(page,'/register');await setLocale(page,lang);
    await page.locator('input[name="display_name"]').fill('   ');await page.getByLabel('Email',{exact:true}).fill('fixture-unsubmitted@example.test');
    await page.locator('input[name="password"]').fill('temporary-password');await page.locator('input[name="confirm_password"]').fill('temporary-password');
    await page.locator('form').evaluate(f=>f.requestSubmit());
    await page.getByRole('alert').filter({hasText:lang==='en'?'Your name cannot contain only spaces.':'Tên không được chỉ chứa khoảng trắng.'}).waitFor();
    await page.locator('input[name="display_name"]').fill('Unsubmitted fixture');await page.locator('input[name="confirm_password"]').fill('mismatched-confirmation');await page.locator('form').evaluate(f=>f.requestSubmit());await page.getByRole('alert').waitFor();
    await scan(page,`register ${lang} validation`);await page.screenshot({path:join(out,`register-${lang}.png`),fullPage:true});
    await visit(page,'/login');await page.screenshot({path:join(out,`login-${lang}.png`),fullPage:true});
  }
  evidence.checks.push('VI/EN registration validation before any write request');
});

test('User 1: genuine profile summary, dashboard retry and mobile navigation', async t=>{
  const page=await pageFor(t);const auth=await loadAuthenticated(page,'/');
  const card=page.getByRole('heading',{name:'Learning profile',exact:true}).locator('..').locator('..');
  await page.getByRole('heading',{name:'Learning profile',exact:true}).waitFor();
  if(auth.user.self_assessed_level) assert.ok((await card.textContent()).includes(auth.user.self_assessed_level));
  await scan(page,'dashboard new profile summary EN');await page.screenshot({path:join(out,'dashboard-en-desktop.png'),fullPage:true});
  await page.route('**/api/quizzes/my-results',route=>route.abort('failed'));await page.reload({waitUntil:'networkidle'});
  const alert=page.getByRole('alert').filter({has:page.getByRole('button',{name:'Retry',exact:true})});await alert.waitFor();
  await page.unroute('**/api/quizzes/my-results');const recovered=page.waitForResponse(r=>r.url().endsWith('/api/quizzes/my-results')&&r.status()===200);await alert.getByRole('button',{name:'Retry',exact:true}).click();await recovered;await alert.waitFor({state:'hidden'});
  await page.setViewportSize({width:390,height:844});await setLocale(page,'vi');await page.screenshot({path:join(out,'dashboard-vi-mobile.png'),fullPage:true});
  const trigger=page.getByRole('button',{name:'Mở điều hướng',exact:true});await trigger.click();
  const drawer=page.getByRole('dialog').filter({has:page.getByRole('button',{name:'Đóng điều hướng',exact:true})});await drawer.waitFor();
  await scan(page,'mobile VI navigation drawer');await page.screenshot({path:join(out,'mobile-navigation-vi.png'),fullPage:true});
  await page.keyboard.press('Escape');await drawer.waitFor({state:'hidden'});
  assert.ok(await trigger.evaluate(el=>el===document.activeElement));
  assert.ok(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches));
  evidence.checks.push('Dashboard actual profile, real GET results retry, mobile drawer Escape/focus restoration and reduced motion');
});

test('User 1: logout, protected routes and learner versus Admin authorization', async t=>{
  const page=await pageFor(t);await loadAuthenticated(page,'/');
  await page.getByRole('button',{name:/Open account menu/}).click();await page.getByRole('button',{name:'Sign out',exact:true}).click();
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oelp_access_token')),null);
  for(const path of ['/profile','/my-learning','/results','/payments','/learn','/quizzes','/progress','/admin','/lessons/41','/quizzes/4']){await visit(page,path);await page.getByText('Sign in to continue',{exact:true}).waitFor();}
  const response=await page.request.post(base+'/api/users/login',{data:{email:values.DEMO_LEARNER_EMAIL,password:values.DEMO_LEARNER_PASSWORD}});assert.equal(response.status(),200);const data=await response.json();
  await page.evaluate(token=>sessionStorage.setItem('oelp_access_token',token),data.access_token);await visit(page,'/admin');await page.reload({waitUntil:'networkidle'});
  await page.getByRole('heading',{name:"You do not have access",exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Content management',exact:true}).count(),0);
  evidence.checks.push('Explicit logout clears session; 10 guards block anonymous; real learner blocked at Admin');
});

test('User 1: rollback-only fixture verifies successful registration and profile save through the UI', {skip:!process.env.OELP_USER_FIXTURE_URL,timeout:45000}, async t=>{
  const page=await pageFor(t);
  // Forward User requests to an isolated transaction transport running the actual
  // User TestClient, SQL, Argon2 and signing/verification code. No response fixtures.
  const writes=[];
  await page.route('**/api/users/**',async route=>{
    const request=route.request(); const target=process.env.OELP_USER_FIXTURE_URL+new URL(request.url()).pathname;
    const response=await page.request.fetch(target,{method:request.method(),headers:request.headers(),...(request.postData()?{data:request.postData()}:{} )});
    if(['POST','PUT'].includes(request.method())) writes.push({method:request.method(),path:new URL(request.url()).pathname,status:response.status()});
    await route.fulfill({response});
  });
  const email=`user1-browser-fixture-${Date.now()}@example.test`;const password='fixture-browser-passphrase';
  await visit(page,'/register');await page.getByLabel('Full name',{exact:true}).fill('Fixture learner');await page.getByLabel('Email',{exact:true}).fill(email);
  await page.locator('input[name="password"]').fill(password);await page.locator('input[name="confirm_password"]').fill(password);
  await page.getByRole('button',{name:'Create account',exact:true}).click();await page.getByRole('status').filter({hasText:'Your account has been created.'}).waitFor();
  await page.screenshot({path:join(out,'registration-real-sql-success.png'),fullPage:true});
  let releaseCatalog; const catalogGate=new Promise(resolve=>{releaseCatalog=resolve;});
  await page.route('**/api/languages',async route=>{await catalogGate;await route.continue();});
  await visit(page,'/login?returnTo=%2Fprofile');await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByLabel('Full name',{exact:true}).waitFor();
  await page.getByLabel('Loading the language catalog',{exact:true}).waitFor();
  releaseCatalog();
  await page.getByLabel('Loading the language catalog',{exact:true}).waitFor({state:'hidden'});
  await page.unroute('**/api/languages');
  await page.getByLabel('Full name',{exact:true}).fill('Updated fixture learner');await page.getByLabel('About you',{exact:true}).fill('Real profile save in rollback-only fixture.');
  await page.getByLabel('Self-assessed level',{exact:true}).selectOption('B2');await page.getByLabel('Language preference',{exact:true}).selectOption('en');
  const actual=page.waitForResponse(r=>r.url().endsWith('/api/users/me')&&r.request().method()==='PUT'&&r.status()===200);
  await page.locator('form').filter({has:page.locator('input[name="display_name"]')}).evaluate(form=>{form.requestSubmit();form.requestSubmit();});await actual;
  await page.getByText('Your information has been saved.',{exact:true}).waitFor();
  assert.ok(await page.getByRole('button',{name:'Save profile',exact:true}).isDisabled());
  await page.reload({waitUntil:'networkidle'});assert.equal(await page.getByLabel('Full name',{exact:true}).inputValue(),'Updated fixture learner');assert.equal(await page.getByLabel('Self-assessed level',{exact:true}).inputValue(),'B2');assert.equal(await page.getByLabel('Language preference',{exact:true}).inputValue(),'en');
  await scan(page,'real SQL fixture profile saved');await page.screenshot({path:join(out,'profile-real-sql-saved.png'),fullPage:true});
  assert.equal(writes.filter(r=>r.method==='PUT').length,1);assert.ok(writes.every(r=>r.status===200||r.status===201));
  evidence.fixtureWrites=writes;evidence.fixtureRollbackRequired=true;evidence.checks.push('Actual registration 201, login 200, profile PUT/GET 200/reload; real SQL; fixture transaction rolled back by runner');
});
