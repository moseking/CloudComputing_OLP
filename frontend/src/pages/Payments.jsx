import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, CreditCard, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, message } from '../api/client.js';
import { useAuth } from '../auth.jsx';
import {
  Badge, Button, Card, Empty, ErrorBox, Loading, PageTitle, Select, StatusBadge,
  dateTime, money, navigate, useResource,
} from '../components/UI.jsx';
import { checkoutAttemptSlot, isPaymentId, paymentDetailsPath, sandboxCheckoutUrl } from '../lib/checkout.js';
import { t } from '../lib/i18n.js';

export default function Payments({ initialCourse, paymentId }) {
  if (paymentId !== null) return <PaymentDetails id={paymentId} />;
  return <Checkout initialCourse={initialCourse} />;
}

function Checkout({ initialCourse }) {
  const { user } = useAuth();
  const courses = useResource('/api/courses');
  const history = useResource('/api/payments/my-transactions');
  const [courseId, setCourseId] = useState(initialCourse ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [createdId, setCreatedId] = useState(null);
  const submitting = useRef(false);
  const paidCourses = courses.data?.items.filter(course => Number(course.price) > 0) ?? [];
  const selected = paidCourses.find(course => String(course.id) === courseId);

  async function startCheckout(event) {
    event.preventDefault();
    if (!selected || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setCreatedId(null);
    try {
      const slot = checkoutAttemptSlot(user.id, courseId);
      const storedKey = sessionStorage.getItem(slot);
      const key = isPaymentId(storedKey) ? storedKey : crypto.randomUUID();
      sessionStorage.setItem(slot, key);
      // The server sets the price and may return a signed VNPAY Sandbox payment_url.
      const { transaction, payment_url: paymentUrl } = await api('/api/payments', {
        method: 'POST',
        body: { course_id: selected.id },
        headers: { 'Idempotency-Key': key },
      });
      if (!isPaymentId(transaction?.id)) throw new Error(t('Không nhận được mã giao dịch từ máy chủ.'));
      if (transaction.status !== 'PENDING' || !paymentUrl) {
        if (transaction.status === 'FAILED') sessionStorage.removeItem(slot);
        navigate(paymentDetailsPath(transaction.id));
        return;
      }
      const destination = sandboxCheckoutUrl(paymentUrl);
      if (destination) {
        window.location.assign(destination);
        return;
      }
      setCreatedId(transaction.id);
      setError(t('Liên kết thanh toán VNPAY Sandbox không hợp lệ.'));
      history.reload();
    } catch (error) {
      setError(message(error));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageTitle title={t('Thanh toán khóa học')} descriptionClassName="text-base">
        {t('Kiểm tra khóa học và số tiền trước khi tiếp tục.')}
      </PageTitle>

      <div className="mb-4 space-y-3">
        <ErrorBox onRetry={courses.reload}>{courses.error}</ErrorBox>
        <ErrorBox>{error}</ErrorBox>
        {createdId && (
          <Button href={`#${paymentDetailsPath(createdId)}`} variant="secondary">
            {t('Xem chi tiết giao dịch')} <ArrowRight size={16} aria-hidden="true" />
          </Button>
        )}
      </div>
      {courses.loading && <Loading />}
      {courses.data && (paidCourses.length ? (
        <form onSubmit={startCheckout} className="payment-form grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
          <div className="space-y-5">
            <Card>
              <h2 className="mb-4 flex items-center gap-3 text-xl font-bold">
                <BookOpen size={21} className="shrink-0 text-primary-hover" aria-hidden="true" />
                {t('Khóa học')}
              </h2>
              <Select label={t('Chọn khóa học')} value={courseId} disabled={busy} required onChange={(event) => {
                setCourseId(event.target.value);
                setError('');
                setCreatedId(null);
              }}>
                <option value="">{t('Chọn khóa học')}</option>
                {paidCourses.map(course => (
                  <option key={course.id} value={course.id}>
                    {t(course.title)} · {money(course.price, course.currency)}
                  </option>
                ))}
              </Select>
            </Card>

            <Card>
              <h2 className="mb-4 text-xl font-bold">{t('Phương thức thanh toán')}</h2>
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-orange bg-orange-light p-4">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white text-primary-hover">
                  <CreditCard size={23} aria-hidden="true" />
                </span>
                <strong className="text-lg text-navy">VNPAY Sandbox</strong>
                <Badge tone="orange">{t('Thử nghiệm')}</Badge>
              </div>
              <p className="mt-4 flex items-start gap-2 text-sm leading-relaxed text-muted">
                <ShieldCheck size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{t('Khi kết nối VNPAY Sandbox, bạn sẽ thanh toán trên cổng thử nghiệm. Giao dịch không trừ tiền thật.')}</span>
              </p>
            </Card>
          </div>

          <Card>
            <h2 className="text-xl font-bold">{t('Tóm tắt đơn hàng')}</h2>
            {selected ? (
              <>
                <p className="mt-4 break-words text-lg font-semibold">{t(selected.title)}</p>
                <p className="mt-1 text-sm text-muted">{t('Trình độ {0}', [selected.level])}</p>
                <dl className="mt-5 border-t border-border pt-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <dt className="text-sm font-semibold">{t('Tổng thanh toán')}</dt>
                    <dd className="text-2xl font-bold text-primary-hover">{money(selected.price, selected.currency)}</dd>
                  </div>
                </dl>
              </>
            ) : (
              <p className="mt-4 text-sm text-muted">{t('Chọn khóa học để xem số tiền thanh toán.')}</p>
            )}
            <Button type="submit" busy={busy} disabled={!selected} className="mt-5 w-full">
              {t('Tiếp tục thanh toán')} <ArrowRight size={17} aria-hidden="true" />
            </Button>
          </Card>
        </form>
      ) : (
        <Empty>{t('Chưa có khóa học trả phí.')}</Empty>
      ))}

      <PaymentHistory history={history} />
    </div>
  );
}

function PaymentHistory({ history }) {
  return (
    <section className="mt-8 space-y-4" aria-labelledby="payment-history-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="payment-history-title" className="text-xl font-bold">{t('Lịch sử giao dịch')}</h2>
        <Button type="button" variant="secondary" onClick={history.reload} disabled={history.loading}>
          <RefreshCw size={15} aria-hidden="true" /> {t('Làm mới')}
        </Button>
      </div>
      <ErrorBox onRetry={history.reload}>{history.error}</ErrorBox>
      {history.loading && <Loading />}
      {history.data?.items.length === 0 && <Empty>{t('Bạn chưa có giao dịch nào.')}</Empty>}
      <ul className="transaction-list grid gap-4 xl:grid-cols-2">
        {history.data?.items.map(transaction => (
          <li key={transaction.id}>
            <Card className="h-full">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="min-w-0 break-words text-lg font-bold">{t(transaction.course_title)}</h3>
                <StatusBadge status={transaction.status} />
              </div>
              <p className="mt-3 font-semibold">{money(transaction.amount, transaction.currency)}</p>
              <p className="mt-1 text-sm text-muted">{dateTime(transaction.created_at)}</p>
              <a href={`#${paymentDetailsPath(transaction.id)}`} className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-hover hover:underline">
                {t('Xem chi tiết giao dịch')} <ArrowRight size={15} aria-hidden="true" />
              </a>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PaymentDetails({ id }) {
  const { user } = useAuth();
  const valid = isPaymentId(id);
  const payment = useResource(valid ? `/api/payments/${id}` : null);
  const transaction = payment.data?.transaction;
  const resumeUrl = sandboxCheckoutUrl(payment.data?.payment_url);
  const expired = payment.data?.checkout_expired === true;

  function clearAttempt() {
    const slot = checkoutAttemptSlot(user.id, transaction.course_id);
    if (sessionStorage.getItem(slot) === transaction.idempotency_key) sessionStorage.removeItem(slot);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageTitle title={t('Chi tiết giao dịch')} action={(
        <Button href="#/payments" variant="secondary">
          <ArrowLeft size={16} aria-hidden="true" /> {t('Về trang thanh toán')}
        </Button>
      )} />
      {!valid && <ErrorBox>{t('Mã giao dịch không hợp lệ.')}</ErrorBox>}
      <ErrorBox onRetry={payment.reload}>{payment.error}</ErrorBox>
      {payment.loading && <Loading />}
      {transaction && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="break-words text-xl font-bold">{t(transaction.course_title)}</h2>
            <StatusBadge status={transaction.status} />
          </div>
          <p className="mt-4 text-3xl font-bold text-primary-hover">{money(transaction.amount, transaction.currency)}</p>
          <p className="mt-2 break-all text-sm text-muted">{t('Mã: {0}', [transaction.id])}</p>
          <p className="mt-1 text-sm text-muted">{dateTime(transaction.created_at)}</p>

          <div className="mt-5 space-y-4 border-t border-border pt-4">
            {transaction.status === 'PENDING' && !expired && (
              <p>{t('Giao dịch đang chờ xác nhận. Bạn có thể kiểm tra lại trạng thái.')}</p>
            )}
            {transaction.status === 'PENDING' && expired && (
              <p>{t('Liên kết VNPAY đã hết hạn. Bạn có thể tạo giao dịch mới.')}</p>
            )}
            {transaction.status === 'SUCCESS' && (
              <p>{t(transaction.enrollment_confirmed ? 'Đã được cấp quyền học.' : 'Đang chờ xác nhận quyền học.')}</p>
            )}
            <div className="flex flex-wrap gap-3">
              {transaction.status === 'PENDING' && resumeUrl && (
                <Button href={resumeUrl} rel="noreferrer">{t('Tiếp tục thanh toán')}</Button>
              )}
              {(transaction.status === 'PENDING' || (transaction.status === 'SUCCESS' && !transaction.enrollment_confirmed)) && (
                <Button type="button" variant="secondary" onClick={payment.reload}>
                  <RefreshCw size={16} aria-hidden="true" /> {t('Kiểm tra trạng thái')}
                </Button>
              )}
              {(transaction.status === 'FAILED' || (transaction.status === 'PENDING' && expired)) && (
                <Button href={`#/payments?course=${transaction.course_id}`} onClick={clearAttempt}>
                  {t('Thử thanh toán lại')}
                </Button>
              )}
              {transaction.status === 'SUCCESS' && transaction.enrollment_confirmed && (
                <Button href={`#/courses/${transaction.course_id}`}>
                  {t('Vào khóa học')} <ArrowRight size={16} aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
