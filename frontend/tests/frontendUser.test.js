// Requires a running demo API and both roles. Learner scenarios use a demo learner already enrolled in course 4.
// All business requests are read-only.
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
assert.ok(values.DEMO_LEARNER_EMAIL && values.DEMO_LEARNER_PASSWORD, 'Existing demo learner credentials are required.');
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
async function authenticate(page, role = 'LEARNER') {
  await visit(page, '/login');
  await page.getByLabel('Email', { exact: true }).fill(values[`DEMO_${role}_EMAIL`]);
  await page.getByLabel('Password', { exact: true }).fill(values[`DEMO_${role}_PASSWORD`]);
  const loginResponse = page.waitForResponse(response => response.url().endsWith('/api/users/login') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const response = await loginResponse;
  assert.equal(response.status(), 200);
  const data = await response.json();
  await page.waitForURL('**/#/');
  await page.getByRole('heading', { name: role === 'ADMIN' ? 'Admin overview' : 'Learning profile', exact: true }).waitFor();
  return data;
}
async function loadAuthenticated(page, path = '/profile') { const data = await authenticate(page); await visit(page, path); await page.reload({ waitUntil: 'networkidle' }); return data; }
async function scan(page, name) {
  await page.addScriptTag({ content: axe.source });
  const result = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
  evidence.axe.push({ name, violations: result.violations, incomplete: result.incomplete.map(r => ({ id: r.id, nodes: r.nodes.length })) });
  assert.deepEqual(result.violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) })), [], name);
}

test('Learner dashboard replaces Home and shows actual study activity and streak', { timeout: 60000 }, async (t) => {
  const page = await pageFor(t);
  await visit(page, '/');
  assert.equal(await page.getByRole('heading', { name: 'Study statistics', exact: true }).count(), 0);

  const { access_token } = await authenticate(page);
  const headers = { Authorization: `Bearer ${access_token}` };
  const resources = await Promise.all([
    '/api/users/me/learning-activity/summary',
    '/api/users/me/learning-activity/daily?days=7',
    '/api/enrollments/my-courses',
  ].map(path => page.request.get(base + path, { headers })));
  for (const response of resources) assert.equal(response.status(), 200);
  const [summary, daily, enrolled] = await Promise.all(resources.map(response => response.json()));
  const dayCount = new Intl.NumberFormat('en-GB', { style: 'unit', unit: 'day', unitDisplay: 'long' });
  const metric = (label) => page.getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]');
  assert.equal(await metric('Current streak').innerText(), dayCount.format(summary.current_streak));
  assert.equal(await metric('Longest streak').innerText(), dayCount.format(summary.longest_streak));
  assert.equal(await page.locator('aside nav').getByRole('link', { name: 'Dashboard', exact: true })
    .getAttribute('aria-current'), 'page');
  assert.equal(await page.getByRole('heading', { name: 'Build Your Skills', exact: true }).count(), 0);
  assert.equal(await page.getByRole('heading', { name: 'Explore Courses', exact: true }).count(), 0);

  const bars = page.getByRole('list', { name: 'Study time by day' }).getByRole('button');
  await bars.last().waitFor();
  assert.equal(await bars.count(), daily.items.length);
  await bars.first().click();
  assert.equal(await bars.first().getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('heading', { name: 'My Courses', exact: true }).count(), 1);
  assert.equal(await page.getByRole('heading', { name: 'Recent results', exact: true }).count(), 1);
  if (enrolled.items.some(course => course.total_lessons > 0)) {
    await page.getByRole('progressbar', { name: 'Overall progress' }).waitFor();
  } else if (enrolled.items.length) {
    await page.getByText('Your enrolled courses do not have lessons yet.', { exact: true }).waitFor();
  }
  await scan(page, 'Learner dashboard EN desktop');

  await setLocale(page, 'vi');
  for (const width of [360, 390, 768, 1366, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('heading', { name: 'Thời gian học 7 ngày qua', exact: true }).waitFor();
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1, undefined, { timeout: 2000 });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await scan(page, 'Learner dashboard VI mobile');
});

test('Admin dashboard shows live charts, separates roles and opens all transactions by default', { timeout: 90000 }, async (t) => {
  const page = await pageFor(t);
  const { access_token } = await authenticate(page, 'ADMIN');
  const headers = { Authorization: `Bearer ${access_token}` };
  const paymentStats = '/api/payments/admin/stats';
  const revenueStats = '/api/payments/admin/revenue';
  const learnerList = '/api/users/admin/learners';
  for (const url of ['/api/users/admin/stats', '/api/courses/admin/stats', paymentStats, revenueStats + '?year=2026']) {
    const response = await page.request.get(base + url, { headers });
    assert.equal(response.status(), 200);
    assert.equal(response.headers()['cache-control'], 'no-store');
  }
  const totals = await page.request.get(base + paymentStats + '?period=all', { headers }).then(response => response.json());
  assert.equal(totals.statuses.SUCCESS, totals.totals.successful_orders);
  assert.equal(totals.courses.reduce((sum, item) => sum + BigInt(item.sales_vnd), 0n), BigInt(totals.totals.sales_vnd));
  const [learnerMetrics, courseMetrics] = await Promise.all(['/api/users/admin/stats', '/api/courses/admin/stats']
    .map(async path => (await page.request.get(base + path, { headers })).json()));
  const keyMetrics = page.getByRole('region', { name: 'Key metrics', exact: true });
  const metricValue = (label) => keyMetrics.getByText(label, { exact: true }).locator('..').locator('dd')
    .evaluate(node => node.firstChild.textContent.trim());
  const number = new Intl.NumberFormat('en-GB');
  const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'VND' });
  const lifetimeRevenue = currency.format(BigInt(totals.totals.sales_vnd));
  assert.equal(await metricValue('Total learners'), number.format(learnerMetrics.learner_accounts));
  assert.equal(await metricValue('New learners'), number.format(learnerMetrics.new_learners_30d));
  assert.equal(await keyMetrics.locator('dt').first().evaluate(node => getComputedStyle(node).fontSize), '20px');
  const newLearners = keyMetrics.getByText('New learners', { exact: true }).locator('..').locator('dd');
  assert.match(await newLearners.innerText(), /of the 30-learner goal · 30 days/);
  assert.equal(await newLearners.locator('p').evaluate(node => getComputedStyle(node).fontSize), '17px');
  const goalWidth = await newLearners.locator('div > div').evaluate(node => parseFloat(node.style.width));
  assert.ok(Math.abs(goalWidth - Math.min(100, learnerMetrics.new_learners_30d / 30 * 100)) < 0.01);
  assert.equal(await metricValue('Total courses'), number.format(courseMetrics.active_courses));
  assert.equal(await metricValue('Total revenue'), lifetimeRevenue);
  assert.equal(await keyMetrics.locator('dt').count(), 4);
  const learnerResponse = await page.request.get(base + learnerList + '?limit=8', { headers });
  assert.equal(learnerResponse.status(), 200);
  assert.equal(learnerResponse.headers()['cache-control'], 'no-store');
  const { items: learners } = await learnerResponse.json();
  const learnersCard = page.getByRole('heading', { name: 'Learner list', exact: true }).locator('..');
  await learnersCard.waitFor();
  if (learners.length) {
    await learnersCard.getByRole('table').waitFor();
    assert.equal(await learnersCard.locator('tbody tr').count(), learners.length);
    for (const learner of learners) {
      assert.deepEqual(Object.keys(learner).sort(), ['created_at', 'display_name', 'id', 'self_assessed_level']);
      assert.ok(await learnersCard.getByText(learner.display_name || 'Learner', { exact: true }).count());
    }
  }
  const enrollmentCard = page.getByRole('heading', { name: 'Enrollments by course', exact: true }).locator('..');
  await enrollmentCard.waitFor();
  const enrollmentDonut = enrollmentCard.getByRole('img');
  if (await enrollmentDonut.count()) {
    const chart = await enrollmentDonut.boundingBox();
    const card = await enrollmentCard.boundingBox();
    assert.ok(chart.width >= 200);
    assert.ok(Math.abs(chart.x + chart.width / 2 - (card.x + card.width / 2)) <= 2);
  }
  const monthBars = page.getByRole('list', { name: 'Revenue for each month' }).getByRole('button');
  const yearFilter = page.getByLabel('Year', { exact: true });
  const initialYear = await yearFilter.inputValue();
  for (const year of ['2025', '2026', '2027']) {
    const current = await yearFilter.inputValue();
    if (year !== current) {
      const request = page.waitForResponse(response => response.url().endsWith(revenueStats + '?year=' + year) && response.ok());
      await yearFilter.selectOption(year);
      const { months } = await (await request).json();
      assert.deepEqual(months.map(row => row.month), Array.from({ length: 12 }, (_, index) => index + 1));
    }
    await monthBars.nth(11).waitFor();
    assert.equal(await monthBars.count(), 12);
    await monthBars.nth(6).click();
    assert.equal(await monthBars.nth(6).getAttribute('aria-pressed'), 'true');
    assert.equal(await metricValue('Total revenue'), lifetimeRevenue);
  }
  await yearFilter.selectOption(initialYear);
  await monthBars.last().waitFor();
  await page.getByRole('heading', { name: 'Sales by course', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Transaction overview', exact: true }).waitFor();
  await page.getByText('Total paid', { exact: true }).waitFor();
  assert.equal(await page.locator('main').evaluate(node => getComputedStyle(node).fontSize), '18px');
  await scan(page, 'Admin dashboard EN desktop');
  await page.screenshot({ path: join(out, 'admin-overview-en.png'), fullPage: true });
  assert.equal(await page.locator('aside nav').getByRole('link').count(), 3);
  assert.equal(await page.getByRole('search').count(), 0);

  const periodRequest = page.waitForResponse(response => response.url().endsWith(paymentStats + '?period=7d') && response.ok());
  await page.getByLabel('Transaction period').selectOption('7d');
  await periodRequest;
  await page.getByRole('heading', { name: 'Sales by course', exact: true }).waitFor();

  for (const url of ['/learn', '/lessons/41', '/quizzes', '/quizzes/4', '/results']) {
    await visit(page, url);
    assert.equal(new URL(page.url()).hash, '#/admin/overview');
  }
  for (const url of ['/api/quizzes/4', '/api/quizzes/4/results', '/api/quizzes/my-results']) {
    const response = await page.request.get(base + url, { headers });
    assert.equal(response.status(), 403);
    assert.equal((await response.json()).error.code, 'learner_required');
  }
  assert.equal((await page.request.get(base + '/api/quizzes/admin/4', { headers })).status(), 200);

  await visit(page, '/admin/payments');
  assert.equal(await page.getByRole('button', { name: /simulate|retry granting/i }).count(), 0);
  const status = page.getByLabel('Transaction status', { exact: true });
  assert.equal(await status.inputValue(), '');
  for (const code of ['PENDING', 'SUCCESS', 'FAILED', '']) {
    const loaded = page.waitForResponse(response => {
      const { pathname, searchParams } = new URL(response.url());
      return pathname === '/api/payments/admin/transactions'
        && (searchParams.get('status') ?? '') === code && response.ok();
    });
    await status.selectOption(code);
    const items = (await (await loaded).json()).items;
    if (code) assert.ok(items.every(item => item.status === code));
  }

  await visit(page, '/admin/overview');
  await setLocale(page, 'vi');
  await page.getByRole('heading', { name: 'Tổng quan giao dịch', exact: true }).waitFor();
  await page.getByText('Tổng tiền đã thanh toán', { exact: true }).waitFor();
  for (const width of [360, 390, 768, 1366, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.getByRole('heading', { name: 'Doanh số theo khóa học', exact: true }).waitFor();
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1, undefined, { timeout: 2000 });
  }
  await page.setViewportSize({ width: 360, height: 844 });
  await scan(page, 'Admin dashboard VI mobile');
  await page.screenshot({ path: join(out, 'admin-overview-vi-mobile.png'), fullPage: true });
  await visit(page, '/admin/payments');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await scan(page, 'Admin transaction history VI mobile');

  const learnerPage = await pageFor(t);
  const learner = await authenticate(learnerPage);
  for (const url of ['/api/users/admin/stats', learnerList, '/api/courses/admin/stats', paymentStats, revenueStats + '?year=2026']) {
    const response = await learnerPage.request.get(base + url, { headers: { Authorization: `Bearer ${learner.access_token}` } });
    assert.equal(response.status(), 403);
    assert.equal((await response.json()).error.code, 'admin_required');
  }
  await visit(learnerPage, '/admin/overview');
  assert.equal(await learnerPage.getByRole('heading', { name: 'Admin overview', exact: true }).count(), 0);
  assert.deepEqual(evidence.errors, []);
});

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

async function lessonVocabulary(page, token) {
  const response = await page.request.get(base + '/api/lessons/41', {
    headers: { Authorization: 'Bearer ' + token },
  });
  assert.equal(response.status(), 200);
  return (await response.json()).lesson.vocabulary;
}

test('Lesson review: four-choice and word-bank exercises, feedback, summary and restart', { timeout: 45000 }, async (t) => {
  const page = await pageFor(t);
  const { access_token } = await authenticate(page);
  const vocabulary = await lessonVocabulary(page, access_token);
  await page.setViewportSize({ width: 360, height: 844 });
  await setLocale(page, 'vi');
  await visit(page, '/lessons/41?section=practice');
  const panel = page.getByRole('tabpanel');
  await panel.getByRole('heading', { name: 'Ôn tập từ vựng', exact: true }).waitFor();
  assert.equal(await panel.getByRole('heading', { name: 'Thẻ từ vựng', exact: true }).count(), 0);
  assert.equal(await panel.getByRole('heading', { name: 'Luyện viết', exact: true }).count(), 1);
  const progress = panel.getByRole('progressbar', { name: 'Tiến độ ôn tập' });
  const check = panel.getByRole('button', { name: 'Kiểm tra đáp án', exact: true });
  assert.equal(await check.isEnabled(), false);
  await scan(page, 'review four-choice VI 360');

  for (let index = 0; index < 6; index++) {
    const blank = index % 2 === 1;
    const group = panel.getByRole('group', {
      name: blank ? 'Chọn từ để điền vào chỗ trống' : 'Chọn nghĩa đúng của từ', exact: true,
    });
    await group.waitFor();
    assert.equal(await group.getByRole('radio').count(), 4);
    const prompt = group.locator('p[lang="en"]');
    let right;
    if (blank) {
      await group.getByText('Chỗ trống', { exact: true }).waitFor({ state: 'attached' });
      const hint = (await group.getByText(/^Gợi ý nghĩa/).textContent()).replace(/^Gợi ý nghĩa · /, '');
      const term = vocabulary.find((word) => word.meaning === hint).term;
      right = (await group.getByRole('radio').evaluateAll((radios) =>
        radios.map((radio) => radio.labels[0].innerText.trim())))
        .find((option) => option.toLowerCase() === term.toLowerCase());
    } else {
      const term = await prompt.textContent();
      right = vocabulary.find((word) => word.term === term).meaning;
    }
    assert.ok(right);
    const answer = index === 0
      ? (await group.getByRole('radio').evaluateAll((radios) => radios.map((radio) => radio.labels[0].innerText.trim())))
        .find((option) => option !== right)
      : right;
    await group.getByText(answer, { exact: true }).last().click();
    if (blank) assert.ok((await prompt.textContent()).includes(answer));
    await check.click();
    await panel.getByText(index === 0 ? /^Chưa đúng\./ : 'Đúng rồi!').waitFor();
    if (index === 0) await panel.getByRole('status').getByText(right, { exact: true }).waitFor();
    assert.equal(await progress.evaluate((element) => element.value), 100 * (index + 1) / 6);
    await panel.getByRole('button', { name: index === 5 ? 'Xem tổng kết' : 'Câu tiếp theo', exact: true }).click();
  }
  await panel.getByText('Bạn trả lời đúng 5/6 câu.', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Ôn lại', exact: true }).click();
  await panel.getByText('Câu 1/6', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await setLocale(page, 'en');
  await panel.getByRole('heading', { name: 'Vocabulary review', exact: true }).waitFor();
  await panel.getByRole('group', { name: 'Choose the correct meaning' }).waitFor();
  assert.deepEqual(evidence.errors, []);
});

test('Lesson pronunciation: flashcards play words and selected examples play both full sentences', { timeout: 45000 }, async (t) => {
  const page = await pageFor(t);
  const { access_token } = await authenticate(page);
  const [first, second] = await lessonVocabulary(page, access_token);
  const response = await page.request.get(base + '/audio/learning/manifest.json');
  assert.equal(response.status(), 200);
  const manifest = await response.json();
  const panel = page.getByRole('tabpanel');

  async function hear(section, label, source) {
    await section.locator('audio[hidden]').evaluate((element) => { element.muted = true; });
    await section.getByRole('button', { name: label, exact: true }).click();
    await page.waitForFunction((path) => [...document.querySelectorAll('#lesson-content-panel audio[hidden]')].some(
      (player) => player.currentSrc.endsWith(path) && player.currentTime > 0,
    ), source);
  }

  await page.setViewportSize({ width: 1366, height: 900 });
  await visit(page, '/lessons/41?section=vocabulary');
  const pronunciation = panel.locator('section').filter({
    has: page.getByRole('heading', { name: 'Sentence pronunciation', exact: true }),
  });
  await pronunciation.getByText(first.example, { exact: true }).waitFor();
  await pronunciation.getByLabel('Word to practise', { exact: true }).selectOption('1');
  await pronunciation.getByText(second.example, { exact: true }).waitFor();
  const sentenceAudio = manifest.byText[second.example.trim().replace(/\s+/g, ' ')];
  assert.ok(sentenceAudio.uk.src.includes('/example-'));
  assert.ok(sentenceAudio.us.src.includes('/example-'));
  await hear(pronunciation, 'Listen to the example sentence in British English', sentenceAudio.uk.src);
  await hear(pronunciation, 'Listen to the example sentence in American English', sentenceAudio.us.src);

  const flipName = 'Flip card ' + first.term;
  const card = panel.getByRole('article').filter({ has: page.getByRole('button', { name: flipName, exact: true }) });
  const flip = card.getByRole('button', { name: flipName, exact: true });
  await flip.press('Space');
  assert.equal(await flip.getAttribute('aria-pressed'), 'true');
  await card.getByText(first.meaning, { exact: true }).waitFor();
  await card.getByText(first.example, { exact: true }).waitFor();
  const cards = panel.locator('section').filter({
    has: page.getByRole('heading', { name: 'Vocabulary flashcards', exact: true }),
  });
  const wordAudio = manifest.byText[first.term.trim().replace(/\s+/g, ' ')];
  assert.notEqual(wordAudio.uk.src, sentenceAudio.uk.src);
  await hear(cards, 'Listen to ' + first.term + ' in British English', wordAudio.uk.src);
  await hear(cards, 'Listen to ' + first.term + ' in American English', wordAudio.us.src);
  assert.equal(await pronunciation.locator('audio[hidden]').evaluate((player) => player.paused), true);
  await scan(page, 'sentence pronunciation EN 1366');
  await setLocale(page, 'vi');
  await panel.getByRole('heading', { name: 'Luyện phát âm theo câu', exact: true }).waitFor();
  assert.deepEqual(evidence.errors, []);
});

test('Lesson audio refreshes between lessons and plays the sandwich example in both accents', { timeout: 35000 }, async (t) => {
  const page = await pageFor(t);
  await authenticate(page);
  await visit(page, '/lessons/41?section=vocabulary');
  const pronunciation = page.locator('#lesson-content-panel section').filter({
    has: page.getByRole('heading', { name: 'Sentence pronunciation', exact: true }),
  });
  const us = pronunciation.getByRole('button', { name: 'Listen to the example sentence in American English' });
  await us.waitFor();
  const refreshed = page.waitForResponse((response) =>
    response.url().endsWith('/audio/learning/manifest.json') && response.status() === 200,
  );
  await visit(page, '/lessons/43?section=vocabulary');
  const response = await refreshed;
  assert.equal(response.headers()['cache-control'], 'no-cache');
  const tracks = (await response.json()).byText['I would like a sandwich.'];
  const sandwich = await pronunciation.getByRole('option', { name: /^sandwich / }).getAttribute('value');
  assert.notEqual(sandwich, null);
  await pronunciation.getByLabel('Word to practise', { exact: true }).selectOption(sandwich);
  await pronunciation.getByText('I would like a sandwich.', { exact: true }).waitFor();
  const player = pronunciation.locator('audio[hidden]');
  await player.evaluate((element) => { element.muted = true; });
  for (const [accent, label] of [['uk', 'British English'], ['us', 'American English']]) {
    assert.ok(tracks[accent].src);
    await pronunciation.getByRole('button', { name: 'Listen to the example sentence in ' + label, exact: true }).click();
    await page.waitForFunction((source) => [...document.querySelectorAll('audio[hidden]')].some(
      (audio) => audio.currentSrc.endsWith(source) && audio.currentTime > 0,
    ), tracks[accent].src);
  }
  assert.equal(await pronunciation.getByRole('alert').count(), 0);
});

test('User 1: real login returns to a guarded destination and prevents double submission', async t => {
  const page=await pageFor(t); await visit(page,'/profile');
  await page.getByRole('link',{name:'Sign in',exact:true}).last().click();
  await page.getByLabel('Email',{exact:true}).fill(values.DEMO_LEARNER_EMAIL);
  await page.getByLabel('Password',{exact:true}).fill(values.DEMO_LEARNER_PASSWORD);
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
