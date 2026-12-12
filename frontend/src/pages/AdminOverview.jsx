import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Avatar, Badge, Button, Card, ErrorBox, Loading, Select, cx, useResource } from '../components/UI.jsx';
import { getLocale, t } from '../lib/i18n.js';

const periods = [
  ['7d', '7 ngày gần đây'],
  ['30d', '30 ngày gần đây'],
  ['90d', '90 ngày gần đây'],
  ['all', 'Tất cả thời gian'],
];
const transactionStatuses = [
  ['SUCCESS', 'Thành công', '#047857'],
  ['PENDING', 'Đang chờ', '#b45309'],
  ['FAILED', 'Thất bại', '#be123c'],
];
const courseColors = ['#c44700', '#047857', '#1d4ed8', '#7c3aed', '#be123c', '#606b7d'];
const currentYear = Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()));
const revenueYears = Array.from({ length: 5 }, (_, index) => currentYear - 2 + index);
const learnersPageSize = 8;
const newLearnerGoal = 30;

function shareOf(part, total) {
  return total > 0 ? Math.min(1, Number(BigInt(part) * 10000n / BigInt(total)) / 10000) : 0;
}

function Metric({ label, value, bar }) {
  return (
    <div className={cx(
      'flex h-full min-w-0 flex-col rounded-2xl border border-border bg-white p-4 shadow-card sm:p-5',
      bar ? 'justify-center gap-1.5' : 'gap-2',
    )}>
      <dt className={cx('leading-snug', bar ? 'text-xl font-bold text-navy' : 'font-semibold text-muted')}>{t(label)}</dt>
      <dd className={cx(
        'break-words leading-tight font-bold tabular-nums text-navy',
        bar ? 'text-2xl sm:text-[1.875rem]' : 'mt-auto text-[1.875rem]',
      )}>
        {value}
        {bar && (
          <>
            <div aria-hidden="true" className="mt-3 h-1 overflow-hidden rounded-full bg-slate-200">
              <div className={cx('h-full rounded-full', bar.color)} style={{ width: `${bar.share * 100}%` }} />
            </div>
            <p className="mt-2 text-sm leading-snug font-medium text-muted">{bar.note}</p>
          </>
        )}
      </dd>
    </div>
  );
}

function Donut({ segments, total, number, label }) {
  let start = 0;
  const slices = segments.flatMap(({ count, color }) => {
    if (!count) return [];
    const end = start + (count / total) * 100;
    const slice = `${color} ${start}% ${end}%`;
    start = end;
    return [slice];
  });

  return (
    <div className="mx-auto mt-5 flex w-full max-w-lg flex-col items-center gap-5 sm:gap-6">
      <div
        role="img"
        aria-label={`${t(label)} · ${number.format(total)}`}
        className="grid size-44 shrink-0 place-items-center rounded-full sm:size-52"
        style={{ background: total ? `conic-gradient(${slices.join(', ')})` : 'var(--color-border)' }}
      >
        <div aria-hidden="true" className="grid size-[72%] place-content-center rounded-full bg-white px-2 text-center">
          <strong className="text-3xl font-bold tabular-nums text-navy">{number.format(total)}</strong>
          <span className="text-xs text-muted">{t(label)}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 divide-y divide-border">
        {segments.map(({ id, label, count, color }) => (
          <li key={id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
            <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
            <span className="min-w-0 flex-1 break-words">{t(label)}</span>
            <strong className="tabular-nums">{number.format(count)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TransactionChart({ statuses, number }) {
  const total = Object.values(statuses).reduce((sum, count) => sum + count, 0);
  const segments = transactionStatuses.map(([id, label, color]) => ({ id, label, color, count: statuses[id] }));
  return (
    <Card>
      <h3 className="text-xl font-bold">{t('Trạng thái giao dịch')}</h3>
      <Donut segments={segments} total={total} number={number} label="Giao dịch" />
      {total === 0 && <p className="mt-4 text-muted">{t('Chưa có giao dịch trong khoảng đã chọn.')}</p>}
    </Card>
  );
}

function CourseEnrollmentChart({ stats, number }) {
  const segments = stats.leading_courses.map((course, index) => ({
    id: course.course_id,
    label: course.course_title,
    count: course.enrollments,
    color: courseColors[index],
  }));
  const other = stats.enrollments - segments.reduce((sum, segment) => sum + segment.count, 0);
  if (other > 0) segments.push({ id: 'other', label: 'Các khóa còn lại', count: other, color: courseColors[5] });
  return (
    <Card>
      <h2 className="text-xl font-bold">{t('Lượt ghi danh theo khóa học')}</h2>
      <p className="mt-1 text-sm text-muted">{t('Gồm ghi danh khóa miễn phí và trả phí.')}</p>
      {stats.enrollments > 0 ? (
        <Donut segments={segments} total={stats.enrollments} number={number} label="Lượt ghi danh" />
      ) : (
        <p className="mt-4 text-muted">{t('Chưa có lượt ghi danh.')}</p>
      )}
    </Card>
  );
}

function MonthlyRevenueChart({ months, total, locale, currency }) {
  const [activeMonth, setActiveMonth] = useState(null);
  const entries = months.map(({ month, sales_vnd }) => ({ month, sales: BigInt(sales_vnd) }));
  const highest = entries.reduce((maximum, entry) => entry.sales > maximum ? entry.sales : maximum, 0n);
  const selected = activeMonth === null
    ? (entries.findLast(entry => entry.sales > 0n) ?? entries[0])
    : entries[activeMonth - 1];
  const monthFormat = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  const monthName = (month) => monthFormat.format(Date.UTC(2000, month - 1, 1));
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2 border-t border-border pt-4">
        <p className="text-sm text-muted">
          {t('Tổng doanh thu năm')} <strong className="ml-1 break-words text-xl text-navy">{currency.format(total)}</strong>
        </p>
        <p aria-live="polite" className="break-words font-semibold text-primary-hover">
          {monthName(selected.month)} · {currency.format(selected.sales)}
        </p>
      </div>
      <ol aria-label={t('Doanh thu từng tháng')} className="mt-3 grid grid-cols-12 gap-0.5 rounded-xl bg-slate-50 px-1 pt-3 sm:gap-1 sm:px-2">
        {entries.map(({ month, sales }) => {
          const active = selected.month === month;
          return (
            <li key={month} className="min-w-0">
              <button type="button" aria-pressed={active}
                aria-label={`${month} · ${monthName(month)} · ${currency.format(sales)}`}
                onClick={() => setActiveMonth(month)}
                className="flex w-full flex-col items-center rounded-md text-xs font-semibold tabular-nums hover:bg-orange-light focus-visible:bg-orange-light">
                <span aria-hidden="true" className="flex h-32 w-full max-w-14 items-end justify-center border-b border-slate-200 px-0.5 sm:h-40 sm:px-1">
                  <span className={cx('w-full rounded-t', sales === 0n ? 'bg-slate-300' : (active ? 'bg-primary-hover' : 'bg-orange'))}
                    style={{ height: sales > 0n ? `max(2px, ${Number(sales * 1000n / highest) / 10}%)` : '1px' }} />
                </span>
                <span aria-hidden="true" className={`py-2 ${active ? 'text-primary-hover' : 'text-muted'}`}>{month}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {total === 0n && <p className="mt-3 text-sm text-muted">{t('Chưa có doanh thu trong năm đã chọn.')}</p>}
    </>
  );
}

function CourseSalesList({ courses, number, currency }) {
  return (
    <Card>
      <h3 className="text-xl font-bold">{t('Doanh số theo khóa học')}</h3>
      {courses.length === 0 ? (
        <p className="mt-4 text-muted">{t('Chưa có giao dịch thành công trong khoảng đã chọn.')}</p>
      ) : (
        <ul className="mt-4 divide-y divide-border">
          {courses.map(course => (
            <li key={course.course_id} className="space-y-2 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <strong className="min-w-0 break-words">{course.course_title}</strong>
                <span className="font-semibold tabular-nums">{currency.format(BigInt(course.sales_vnd))}</span>
              </div>
              <p className="text-sm text-muted">
                {t('{0} người mua · {1} giao dịch thành công', [number.format(course.buyers), number.format(course.successful_orders)])}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function LearnerList({ learners, dateFormat, page, setPage }) {
  const items = learners.data?.items;
  return (
    <Card className="min-w-0 space-y-4">
      <h2 className="text-xl font-bold">{t('Danh sách học viên')}</h2>
      <ErrorBox onRetry={learners.reload}>{learners.error}</ErrorBox>
      {learners.loading && <Loading />}
      {items?.length === 0 && <p className="text-muted">{t('Chưa có tài khoản học viên.')}</p>}
      {items?.length > 0 && (
        <table className="w-full table-fixed text-left">
          <thead>
            <tr className="bg-slate-50 text-sm text-muted">
              <th scope="col" className="w-[46%] rounded-tl-lg px-2 py-3 sm:px-3">{t('Học viên')}</th>
              <th scope="col" className="w-[24%] px-2 py-3 sm:px-3">{t('Trình độ')}</th>
              <th scope="col" className="w-[30%] rounded-tr-lg px-2 py-3 sm:px-3">{t('Ngày đăng ký')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map(learner => (
              <tr key={learner.id}>
                <th scope="row" className="min-w-0 px-2 py-3.5 font-semibold sm:px-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar name={learner.display_name || t('Học viên')} className="hidden size-9 shrink-0 sm:grid" />
                    <span className="min-w-0 break-words">{learner.display_name || t('Học viên')}</span>
                  </div>
                </th>
                <td className="break-words px-2 py-3.5 text-sm text-muted sm:px-3">
                  {learner.self_assessed_level ? <Badge tone="blue">{learner.self_assessed_level}</Badge> : t('Chưa xác định')}
                </td>
                <td className="break-words px-2 py-3.5 text-sm tabular-nums text-muted sm:px-3">
                  {dateFormat.format(new Date(learner.created_at))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(page > 0 || learners.data?.has_more) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="secondary" disabled={page === 0 || learners.loading} onClick={() => setPage(page - 1)}>{t('Trang trước')}</Button>
          <span className="text-sm text-muted">{t('Trang {0}', [page + 1])}</span>
          <Button type="button" variant="secondary" disabled={!learners.data?.has_more || learners.loading} onClick={() => setPage(page + 1)}>{t('Trang sau')}</Button>
        </div>
      )}
    </Card>
  );
}

export default function AdminOverview() {
  const [period, setPeriod] = useState('30d');
  const [year, setYear] = useState(currentYear);
  const [learnerPage, setLearnerPage] = useState(0);
  const users = useResource('/api/users/admin/stats');
  const learners = useResource(`/api/users/admin/learners?limit=${learnersPageSize}&offset=${learnerPage * learnersPageSize}`);
  const courses = useResource('/api/courses/admin/stats');
  const lifetimePayments = useResource('/api/payments/admin/stats?period=all');
  const filteredPayments = useResource(period === 'all' ? null : `/api/payments/admin/stats?period=${period}`);
  const payments = period === 'all' ? lifetimePayments : filteredPayments;
  const revenue = useResource(`/api/payments/admin/revenue?year=${year}`);
  const sales = payments.data?.period === period ? payments.data : null;
  const lifetimeRevenue = lifetimePayments.data ? BigInt(lifetimePayments.data.totals.sales_vnd) : null;
  const yearlyRevenue = revenue.data?.year === year
    ? revenue.data.months.reduce((sum, month) => sum + BigInt(month.sales_vnd), 0n)
    : null;
  const locale = getLocale() === 'en' ? 'en-GB' : 'vi-VN';
  const number = new Intl.NumberFormat(locale);
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
  const currency = new Intl.NumberFormat(locale, { style: 'currency', currency: 'VND' });
  const dateFormat = new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh',
  });
  const metricBar = (part, total, color, note, detail) => {
    if (part == null || total == null) return undefined;
    const share = shareOf(part, total);
    return { share, color, note: t(note, [percent.format(share), detail]) };
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-navy sm:text-[2.125rem]">{t('Tổng quan quản trị')}</h1>
        <Button type="button" variant="secondary"
          disabled={users.loading || courses.loading || lifetimePayments.loading || payments.loading || revenue.loading || learners.loading}
          onClick={() => {
            users.reload();
            courses.reload();
            lifetimePayments.reload();
            if (period !== 'all') filteredPayments.reload();
            revenue.reload();
            learners.reload();
          }}>
          <RefreshCw size={17} aria-hidden="true" /> {t('Làm mới')}
        </Button>
      </header>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <section aria-labelledby="admin-learning-title" className="flex min-w-0 flex-col gap-3">
          <h2 id="admin-learning-title" className="text-xl font-bold">{t('Chỉ số tổng quan')}</h2>
          <ErrorBox onRetry={users.reload}>{users.error && `${t('Tổng học viên')} · ${t(users.error)}`}</ErrorBox>
          <ErrorBox onRetry={courses.reload}>{courses.error && `${t('Ghi danh và khóa học')} · ${t(courses.error)}`}</ErrorBox>
          <ErrorBox onRetry={lifetimePayments.reload}>{lifetimePayments.error && `${t('Tổng doanh thu')} · ${t(lifetimePayments.error)}`}</ErrorBox>
          {(users.loading || courses.loading || lifetimePayments.loading) && <Loading />}
          <dl className="grid flex-1 grid-cols-2 gap-3">
            {users.data && <>
              <Metric label="Tổng học viên" value={number.format(users.data.learner_accounts)}
                bar={metricBar(users.data.learners_with_activity, users.data.learner_accounts, 'bg-indigo-600', '{0} có hoạt động học')} />
              <Metric label="Học viên mới" value={users.data.new_learners_30d == null ? '—' : number.format(users.data.new_learners_30d)}
                bar={metricBar(users.data.new_learners_30d, newLearnerGoal, 'bg-rose-600', '{0} mục tiêu {1} học viên · 30 ngày', number.format(newLearnerGoal))} />
            </>}
            {courses.data && (
              <Metric label="Tổng khóa học" value={number.format(courses.data.active_courses)}
                bar={metricBar(courses.data.active_courses_with_enrollments, courses.data.active_courses, 'bg-orange', '{0} khóa có lượt ghi danh')} />
            )}
            {lifetimeRevenue !== null && (
              <Metric label="Tổng doanh thu" value={currency.format(lifetimeRevenue)}
                bar={metricBar(yearlyRevenue, lifetimeRevenue, 'bg-emerald-700', '{0} từ năm {1}', String(year))} />
            )}
          </dl>
        </section>

        <section aria-labelledby="admin-revenue-title" className="min-w-0">
          <Card className="h-full space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <h2 id="admin-revenue-title" className="text-xl font-bold">{t('Doanh thu theo tháng')}</h2>
                <p className="mt-1 text-sm text-muted">{t('Giao dịch thử nghiệm thành công, tính theo giờ Việt Nam.')}</p>
              </div>
              <Select label={t('Năm')} value={year} onChange={(event) => setYear(Number(event.target.value))}>
                {revenueYears.map(value => <option key={value} value={value}>{value}</option>)}
              </Select>
            </div>
            <ErrorBox onRetry={revenue.reload}>{revenue.error}</ErrorBox>
            {revenue.loading && <Loading />}
            {yearlyRevenue !== null && (
              <MonthlyRevenueChart key={year} months={revenue.data.months} total={yearlyRevenue} locale={locale} currency={currency} />
            )}
          </Card>
        </section>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        {courses.data?.leading_courses && <CourseEnrollmentChart stats={courses.data} number={number} />}
        <LearnerList learners={learners} dateFormat={dateFormat} page={learnerPage} setPage={setLearnerPage} />
      </div>

      <section aria-labelledby="admin-sales-title" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="admin-sales-title" className="text-xl font-bold">{t('Tổng quan giao dịch')}</h2>
            <p className="mt-1 text-sm text-muted">{t('Số liệu thử nghiệm theo giờ Việt Nam. Tổng tiền chỉ tính giao dịch thành công.')}</p>
          </div>
          <Select label={t('Khoảng thời gian giao dịch')} value={period} onChange={(event) => setPeriod(event.target.value)}>
            {periods.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </Select>
        </div>
        {period !== 'all' && <ErrorBox onRetry={payments.reload}>{payments.error}</ErrorBox>}
        {payments.loading && <Loading />}
        {sales && <>
          <dl className="grid gap-3 sm:grid-cols-3">
            <Metric label="Tổng tiền đã thanh toán" value={currency.format(BigInt(sales.totals.sales_vnd))} />
            <Metric label="Người đã mua khóa học" value={number.format(sales.totals.buyers)} />
            <Metric label="Giao dịch thành công" value={number.format(sales.totals.successful_orders)} />
          </dl>
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <TransactionChart statuses={sales.statuses} number={number} />
            <CourseSalesList courses={sales.courses} number={number} currency={currency} />
          </div>
        </>}
      </section>
    </div>
  );
}
