import React, { useRef, useState } from 'react';
import { t } from '../lib/i18n.js';
import { api, message, userEvent, logoutSession } from '../api/client.js';
import { useAuth } from '../auth.jsx';
import { PasswordInput } from './Account.jsx';
import { Button, Card, ErrorBox, Input, PageTitle, SuccessBox } from '../components/UI.jsx';
import { passwordStrength } from '../lib/passwordStrength.js';

export default function UserSecurity({ mode, token }) {
  const { clearSession } = useAuth();
  const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const [done, setDone] = useState(false); const [password, setPassword] = useState(''); const lock = useRef(false);
  const titles = { forgot: 'Quên mật khẩu', reset: 'Đặt lại mật khẩu', email: 'Đổi email đăng nhập', verify: 'Xác minh email' };
  async function submit(event) {
    event.preventDefault(); if (lock.current) return;
    setError(''); const data = Object.fromEntries(new FormData(event.currentTarget));
    if (mode === 'reset' && data.password !== data.confirm_password) { setError(t('Mật khẩu xác nhận chưa khớp.')); return; }
    if (['reset', 'verify'].includes(mode) && !token) { setError(t('Liên kết không hợp lệ hoặc đã hết hạn.')); return; }
    lock.current = true; setSaving(true);
    try {
      const path = { forgot: 'forgot-password', reset: 'reset-password', email: 'me/email-change', verify: 'verify-email' }[mode];
      const body = mode === 'forgot' ? { email: data.email.trim() } : mode === 'reset' ? { token, new_password: data.password } : mode === 'verify' ? { token } : { new_email: data.new_email.trim(), current_password: data.current_password };
      await api('/api/users/' + path, { method: 'POST', body }); setDone(true); userEvent();
      if (['reset','verify'].includes(mode)) { try { await logoutSession(); } catch {} clearSession(); }
      if (['reset', 'verify'].includes(mode)) window.history.replaceState(null, '', mode === 'reset' ? '#/reset-password' : '#/verify-email');
    } catch (error) { setError(message(error)); }
    finally { lock.current = false; setSaving(false); }
  }
  return <div className="mx-auto max-w-xl"><PageTitle title={t(titles[mode])}>{t(mode === 'email' ? 'Email hiện tại chỉ thay đổi sau khi xác minh địa chỉ mới. Bạn cần nhập mật khẩu để xác nhận yêu cầu.' : 'Dùng liên kết trong email để bảo vệ tài khoản của bạn.')}</PageTitle><Card><ErrorBox>{error}</ErrorBox>{done ? <><SuccessBox>{t(mode === 'reset' ? 'Mật khẩu đã được đổi. Vui lòng đăng nhập lại.' : mode === 'verify' ? 'Email đã được xác minh. Vui lòng đăng nhập lại bằng email mới.' : 'Nếu thông tin phù hợp, hướng dẫn xác minh sẽ được gửi qua email.')}</SuccessBox>{['reset', 'verify'].includes(mode) && <Button href="#/login" className="mt-5">{t('Đăng nhập')}</Button>}</> : <form onSubmit={submit} className="space-y-5">{mode === 'forgot' && <Input type="email" label={t('Email')} name="email" autoComplete="email" required maxLength={254} />}{mode === 'email' && <><Input type="email" label={t('Email mới')} name="new_email" required maxLength={254} autoComplete="email" /><PasswordInput label="Mật khẩu hiện tại" name="current_password" /></>}{mode === 'reset' && <><PasswordInput register value={password} onChange={event => setPassword(event.target.value)} /><p role="status" className="text-xs text-muted">{t('Độ mạnh mật khẩu')}: {t({ weak: 'Cần cải thiện', fair: 'Phù hợp', strong: 'Mạnh' }[passwordStrength(password)])}. {t('Dùng ít nhất 8 ký tự; mật khẩu dài và đa dạng ký tự sẽ khó đoán hơn.')}</p><PasswordInput register name="confirm_password" label="Xác nhận mật khẩu" /></>}{mode === 'verify' && <p className="text-sm text-muted">{t('Xác nhận để cập nhật email đăng nhập. Các phiên đăng nhập hiện có sẽ được thu hồi.')}</p>}<Button type="submit" busy={saving}>{t(mode === 'verify' ? 'Xác minh email' : mode === 'reset' ? 'Lưu mật khẩu mới' : 'Gửi hướng dẫn xác minh')}</Button></form>}{mode === 'forgot' && <a href="#/login" className="mt-5 block text-sm font-semibold text-primary-hover">{t('Quay lại đăng nhập')}</a>}</Card></div>;
}
