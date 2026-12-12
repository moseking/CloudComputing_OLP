import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, Empty, ErrorBox, Loading, PageTitle, Select, StatusBadge, dateTime, money, useResource } from '../components/UI.jsx';
import { t } from '../lib/i18n.js';

const PAGE_SIZE = 20;

export default function AdminPayments() {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const params = new URLSearchParams({ limit: PAGE_SIZE, offset: page * PAGE_SIZE });
  if (status) params.set('status', status);
  const transactions = useResource(`/api/payments/admin/transactions?${params}`);

  return (
    <>
      <PageTitle title={t('Quản trị giao dịch')}>
        {t('Lịch sử giao dịch của học viên, mới nhất trước.')}
      </PageTitle>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Select label={t('Trạng thái giao dịch')} value={status} onChange={(event) => {
          setStatus(event.target.value);
          setPage(0);
        }}>
          <option value="">{t('Tất cả trạng thái')}</option>
          <option value="PENDING">{t('Đang chờ')}</option>
          <option value="SUCCESS">{t('Thành công')}</option>
          <option value="FAILED">{t('Thất bại')}</option>
        </Select>
        <Button type="button" variant="secondary" disabled={transactions.loading} onClick={transactions.reload}>
          <RefreshCw size={15} aria-hidden="true" /> {t('Làm mới')}
        </Button>
      </div>
      <ErrorBox onRetry={transactions.reload}>{transactions.error}</ErrorBox>
      {transactions.loading && <Loading />}
      {transactions.data?.items.length === 0 && <Empty>{t('Không có giao dịch ở trạng thái đã chọn.')}</Empty>}
      {transactions.data?.items.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-white shadow-card">
          {transactions.data.items.map(transaction => (
            <li key={transaction.id} className="grid gap-4 p-4 sm:p-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
              <div className="min-w-0">
                <h2 className="break-words text-lg font-bold">{t(transaction.course_title)}</h2>
                <p className="mt-1 break-all text-xs text-muted">{t('Mã học viên {0}', [transaction.user_id])}</p>
                <p className="mt-1 break-all text-xs text-muted">{t('Mã: {0}', [transaction.id])}</p>
              </div>
              <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted">{t('Số tiền')}</dt>
                  <dd className="mt-1 break-words font-semibold">{money(transaction.amount, transaction.currency)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">{t('Thời điểm tạo')}</dt>
                  <dd className="mt-1 break-words text-sm">{dateTime(transaction.created_at)}</dd>
                </div>
                <div className="col-span-2 lg:col-span-1">
                  <dt className="sr-only">{t('Trạng thái giao dịch')}</dt>
                  <dd className="[&_.status-badge]:text-xs">
                    <StatusBadge status={transaction.status} />
                    {transaction.status === 'SUCCESS' && (
                      <p className="mt-1 text-xs text-muted">
                        {t(transaction.enrollment_confirmed ? 'Đã được cấp quyền học.' : 'Đang chờ xác nhận quyền học.')}
                      </p>
                    )}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
      {(page > 0 || transactions.data?.has_more) && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="secondary" disabled={page === 0 || transactions.loading} onClick={() => setPage(page - 1)}>{t('Trang trước')}</Button>
          <span className="text-sm text-muted">{t('Trang {0}', [page + 1])}</span>
          <Button type="button" variant="secondary" disabled={!transactions.data?.has_more || transactions.loading} onClick={() => setPage(page + 1)}>{t('Trang sau')}</Button>
        </div>
      )}
    </>
  );
}
