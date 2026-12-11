import { useRef, useState } from 'react';
import { api, message } from '../api/client.js';
import { Button, Card, ErrorBox, Input, PageTitle, SuccessBox } from '../components/UI.jsx';
import { t } from '../lib/i18n.js';

export default function RegistrationEmail({ resend, token }) {
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const submitLock = useRef(false);

  async function submit(event) {
    event.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true;
    setSaving(true);
    setError('');
    try {
      const email = resend ? new FormData(event.currentTarget).get('email').trim() : null;
      await api(resend ? '/api/users/resend-verification' : '/api/users/verify-registration-email', {
        method: 'POST', body: resend ? { email } : { token },
      });
      if (!resend) window.history.replaceState(null, '', '#/verify-registration-email');
      setDone(true);
    } catch (failure) {
      setError(message(failure));
    } finally {
      submitLock.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl">
      <PageTitle title={t(resend ? 'Gửi lại email xác minh' : 'Xác minh email')} />
      <Card>
        <ErrorBox>{error || (!resend && !token && !done ? t('Liên kết không hợp lệ hoặc đã hết hạn.') : '')}</ErrorBox>
        {done ? (
          <SuccessBox>{t(resend ? 'Nếu thông tin phù hợp, hướng dẫn xác minh sẽ được gửi qua email.' : 'Email đã được xác minh. Bạn có thể đăng nhập.')}</SuccessBox>
        ) : (resend || token) && (
          <form onSubmit={submit} className="space-y-5">
            {resend ? <Input type="email" label={t('Email')} name="email" autoComplete="email" maxLength={254} required /> : <p className="text-sm text-muted">{t('Xác minh địa chỉ email để hoàn tất đăng ký tài khoản.')}</p>}
            <Button type="submit" busy={saving}>{t(resend ? 'Gửi lại email xác minh' : 'Xác minh email')}</Button>
          </form>
        )}
        <div className="mt-5 flex flex-wrap gap-4 text-sm font-semibold text-primary-hover">
          <a href="#/login">{t('Quay lại đăng nhập')}</a>
          {!resend && !done && <a href="#/resend-verification">{t('Gửi lại email xác minh')}</a>}
        </div>
      </Card>
    </div>
  );
}
