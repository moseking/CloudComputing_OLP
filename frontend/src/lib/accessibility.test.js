import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale, t } from './i18n.js';
import { brandAccessibleName, accountAccessibleName, passwordVisibilityLabel } from './accessibility.js';
import { initials } from './learning.js';

test('FU-04: brand name includes its visible text in both locales and collapsed form', () => {
  for (const locale of ['vi', 'en']) {
    setLocale(locale);
    for (const text of ['OELP', 'Online English', 'Learning Platform']) {
      assert.ok(brandAccessibleName().includes(t(text)));
    }
    assert.ok(brandAccessibleName(true).includes('OELP'));
    assert.ok(brandAccessibleName(true).includes(t('Home')));
    assert.ok(!brandAccessibleName(true).includes(t('Learning Platform')));
  }
});
test('FU-04: account name includes visible initials and the action', () => {
  for (const locale of ['vi', 'en']) {
    setLocale(locale);
    for (const name of ['Demo Admin', 'Nguyễn Minh Anh']) {
      assert.ok(accountAccessibleName(name).includes(initials(name)));
      assert.ok(accountAccessibleName(name).includes(t('Mở menu tài khoản')));
    }
  }
});
test('FU-05: password and confirmation visibility labels follow locale without label-case lookup', () => {
  setLocale('en');
  assert.equal(passwordVisibilityLabel(false), 'Show password');
  assert.equal(passwordVisibilityLabel(true), 'Hide password');
  assert.equal(passwordVisibilityLabel(false, true), 'Show confirmation password');
  assert.equal(passwordVisibilityLabel(true, true), 'Hide confirmation password');
  setLocale('vi');
  assert.equal(passwordVisibilityLabel(false), 'Hiện mật khẩu');
  assert.equal(passwordVisibilityLabel(true), 'Ẩn mật khẩu');
  assert.equal(passwordVisibilityLabel(false, true), 'Hiện mật khẩu xác nhận');
  assert.equal(passwordVisibilityLabel(true, true), 'Ẩn mật khẩu xác nhận');
});
