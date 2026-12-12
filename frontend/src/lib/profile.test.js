import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileDraft, profilePayload, profileChanged, safeReturnTo } from './profile.js';
import { blockNavigation, mayNavigate, permitNavigation } from './navigationGuard.js';
import { setLocale, t } from './i18n.js';
const user = { display_name: 'Learner', bio: 'Hello', self_assessed_level: null, language_preferences: [{ language_code: 'en', level: 'A1' }], role: 'learner', email: 'private@example.test' };
test('profile draft keeps only supported fields and does not mutate the user', () => {
  const draft = profileDraft(user); draft.language_preferences[0].level = 'B2';
  assert.equal(user.language_preferences[0].level, 'A1');
  assert.deepEqual(Object.keys(draft), ['display_name','bio','self_assessed_level','language_preferences']);
});
test('profile normalization trims names, keeps bio and omits unselected language rows', () => {
  const draft = { ...profileDraft(user), display_name: '  Name  ', bio: ' spaced bio ', language_preferences: [{language_code:'',level:'A1'}] };
  assert.deepEqual(profilePayload(draft), { display_name:'Name',bio:' spaced bio ',self_assessed_level:null,language_preferences:[] });
});
test('dirty detection compares supported values and reset uses the latest server profile', () => {
  const draft = profileDraft(user); assert.equal(profileChanged(draft,user), false);
  draft.self_assessed_level = 'B2'; assert.equal(profileChanged(draft,user), true);
  assert.equal(profileChanged(profileDraft(user),user), false);
});
test('empty profile keeps a language picker without becoming dirty', () => {
  const empty = { ...user, language_preferences: [] }; const draft = profileDraft(empty);
  assert.equal(draft.language_preferences.length,1); assert.equal(profileChanged(draft,empty),false);
});
test('safe return accepts only internal application destinations', () => {
  for (const value of ['/profile','/lessons/41?section=grammar','/admin','/admin/overview','/admin/payments','/courses/4','/results?quiz=4']) assert.equal(safeReturnTo(value),value);
  for (const value of [null,'//evil.test','https://evil.test','javascript:alert(1)','/login','/register','/profile#other','/profile\\other','/profile\n']) assert.equal(safeReturnTo(value),'/');
});
test('navigation guard blocks a draft, permits one confirmed destination and releases on cleanup', () => {
  const calls=[]; const release=blockNavigation(next => {calls.push(next);return false;});
  assert.equal(mayNavigate('/courses'),false); permitNavigation('/courses'); assert.equal(mayNavigate('/courses'),true);
  assert.equal(mayNavigate('/courses'),false); assert.deepEqual(calls,['/courses','/courses']);
  release(); assert.equal(mayNavigate('/profile'),true);
});
test('old guard cleanup cannot remove a newer active guard', () => {
  const old=blockNavigation(()=>true);const current=blockNavigation(()=>false);old();assert.equal(mayNavigate('/'),false);current();
});
test('new profile, recovery and discard UI translates live in VI/EN', () => {
  setLocale('en'); assert.equal(t('Hủy thay đổi'),'Cancel changes');assert.equal(t('Bạn có thay đổi chưa lưu.'),'You have unsaved changes.');
  assert.equal(t('Hồ sơ học tập'),'Learning profile'); assert.equal(t('Rời trang khi chưa lưu?'),'Leave without saving?');
  setLocale('vi'); assert.equal(t('Hủy thay đổi'),'Hủy thay đổi');assert.equal(t('Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.'),'Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.');
});
