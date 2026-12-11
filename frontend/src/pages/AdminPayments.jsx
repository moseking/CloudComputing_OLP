import { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, message } from '../api/client.js';
import { Button, Card, Empty, ErrorBox, Loading, PageTitle, Select, StatusBadge, SuccessBox, dateTime, money, useResource } from '../components/UI.jsx';
import { t } from '../lib/i18n.js';

const PAGE_SIZE = 20;

export default function AdminPayments() {
  const [status, setStatus] = useState('PENDING');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const actionLock = useRef(false);
  const params = new URLSearchParams({ limit: PAGE_SIZE, offset: page * PAGE_SIZE });
  if (status) params.set('status', status);
  const transactions = useResource(`/api/payments/admin/transactions?${params}`);

  async function simulate(transaction, scenario) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(transaction.id);
    setError('');
    setNotice('');
    try {
      const result = await api(`/api/payments/${transaction.id}/simulate-result`, {
        method: 'POST', body: { scenario },
      });
      const messages = {
        granted: 'Course Service đã xác nhận cấp quyền học.',
        pending_confirmation: 'Thanh toán đã ghi nhận; quyền học đang chờ xác nhận. Thử lại cùng giao dịch để gửi lại thông báo.',
        not_granted: 'Giao dịch chưa được cấp quyền học.',
      };
      setNotice(t(messages[result.access_status]));
      if (page > 0 && status === 'PENDING' && transactions.data?.items.length === 1) setPage(page - 1);
      else transactions.reload();
    } catch (failure) {
      setError(message(failure));
      transactions.reload();
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  }

  return (
    <>
      <PageTitle eyebrow={t('THANH TOÁN MÔ PHỎNG')} title={t('Quản trị giao dịch')}>
        {t('Xem giao dịch của học viên và xử lý trực tiếp các giao dịch đang chờ.')}
      </PageTitle>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Select label={t('Trạng thái giao dịch')} value={status} disabled={Boolean(busy)} onChange={(event) => { setStatus(event.target.value); setPage(0); setNotice(''); setError(''); }}>
          <option value="PENDING">{t('Đang chờ')}</option>
          <option value="">{t('Tất cả trạng thái')}</option>
          <option value="SUCCESS">{t('Thành công')}</option>
          <option value="FAILED">{t('Thất bại')}</option>
        </Select>
        <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={transactions.reload}>
          <RefreshCw size={15} /> {t('Làm mới')}
        </Button>
      </div>
      <ErrorBox onRetry={transactions.error ? transactions.reload : undefined}>{error || transactions.error}</ErrorBox>
      <SuccessBox>{notice}</SuccessBox>
      {transactions.loading && <Loading />}
      {transactions.data?.items.length === 0 && <Empty>{t('Không có giao dịch ở trạng thái đã chọn.')}</Empty>}
      <div className="grid gap-4 xl:grid-cols-2">
        {transactions.data?.items.map((transaction) => (
          <Card key={transaction.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold">{transaction.course_title}</h2>
              <StatusBadge status={transaction.status} />
            </div>
            <p className="mt-3 text-sm font-semibold">{money(transaction.amount, transaction.currency)}</p>
            <p className="mt-1 text-xs text-muted">{dateTime(transaction.created_at)}</p>
            <p className="mt-2 break-all text-xs text-muted">{t('Mã học viên {0}', { 0: transaction.user_id })}</p>
            <p className="mt-1 break-all text-xs text-muted">{t('Mã: {0}', { 0: transaction.id })}</p>
            {transaction.status === 'PENDING' && (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button type="button" disabled={Boolean(busy)} onClick={() => simulate(transaction, 'success')}>{t('Mô phỏng thành công')}</Button>
                <Button type="button" variant="secondary" disabled={Boolean(busy)} onClick={() => simulate(transaction, 'failure')}>{t('Mô phỏng thất bại')}</Button>
              </div>
            )}
            {transaction.status === 'SUCCESS' && (
              <div className="mt-4">
                <p className="text-sm">{t(transaction.enrollment_confirmed ? 'Đã được cấp quyền học.' : 'Đang chờ xác nhận quyền học.')}</p>
                {!transaction.enrollment_confirmed && <Button type="button" variant="secondary" className="mt-2" disabled={Boolean(busy)} onClick={() => simulate(transaction, 'success')}>{t('Thử lại cấp quyền học')}</Button>}
              </div>
            )}
          </Card>
        ))}
      </div>
      {(page > 0 || transactions.data?.has_more) && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="secondary" disabled={page === 0 || Boolean(busy)} onClick={() => setPage(page - 1)}>{t('Trang trước')}</Button>
          <span className="text-sm text-muted">{t('Trang {0}', { 0: page + 1 })}</span>
          <Button type="button" variant="secondary" disabled={!transactions.data?.has_more || Boolean(busy)} onClick={() => setPage(page + 1)}>{t('Trang sau')}</Button>
        </div>
      )}
    </>
  );
}
