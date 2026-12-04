import { t } from './i18n.js';
import { initials } from './learning.js';

export function brandAccessibleName(collapsed = false) {
  return [t('OELP'), ...(!collapsed ? [t('Online English'), t('Learning Platform')] : []), t('Home')].join(' ');
}

export function accountAccessibleName(displayName) {
  return `${initials(displayName)} — ${t('Mở menu tài khoản')}`;
}

export function passwordVisibilityLabel(visible, confirmation = false) {
  const key = confirmation
    ? (visible ? 'Ẩn mật khẩu xác nhận' : 'Hiện mật khẩu xác nhận')
    : (visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
  return t(key);
}
