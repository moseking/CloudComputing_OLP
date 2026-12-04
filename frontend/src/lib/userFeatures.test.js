import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passwordStrength } from './passwordStrength.js';
import { setLocale, t } from './i18n.js';
import { safeReturnTo } from './profile.js';
test('password feedback does not impose a different API password policy', () => {
  assert.equal(passwordStrength('tiny'),'weak'); assert.equal(passwordStrength('8characters'),'fair'); assert.equal(passwordStrength('Longer-Password-42!'),'strong');
});
test('new User routes are allowed safe return destinations, external destinations rejected', () => {
  for (const path of ['/recent-lessons','/activity','/notifications','/sessions','/change-email','/leaderboard','/plus']) assert.equal(safeReturnTo(path),path);
  assert.equal(safeReturnTo('//external.example'),'/');assert.equal(safeReturnTo('/reset-password?token=secret'),'/');
});
test('new User screens, security notifications and actual plan states support VI/EN', () => {
  setLocale('en');assert.equal(t('Trang sau'),'Next page');assert.equal(t('Bài học gần đây'),'Recently accessed lessons');assert.equal(t('Ảnh đại diện đã cập nhật'),'Avatar updated');assert.equal(t('NOT_SUBSCRIBED'),'Not subscribed');assert.equal(t('Nâng cấp chưa khả dụng'),'Upgrade is not available yet');
  setLocale('vi');assert.equal(t('NOT_SUBSCRIBED'),'Chưa đăng ký');assert.equal(t('Phiên đăng nhập'),'Phiên đăng nhập');
});
