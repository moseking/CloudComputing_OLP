import { useState } from 'react';
import { Clock3, Flame } from 'lucide-react';
import { Card, cx, useResource } from '../components/UI.jsx';
import { ResourceState } from './UserFeatures.jsx';
import { getLocale, t } from '../lib/i18n.js';

function durationFormatter(locale) {
  const unit = (name) => new Intl.NumberFormat(locale, { style: 'unit', unit: name, unitDisplay: 'short' });
  const hours = unit('hour');
  const minutes = unit('minute');
  const seconds = unit('second');
  return (total) => {
    if (total < 60) return total ? seconds.format(total) : minutes.format(0);
    const fullMinutes = Math.floor(total / 60);
    if (fullMinutes < 60) return minutes.format(fullMinutes);
    const wholeHours = hours.format(Math.floor(fullMinutes / 60));
    return fullMinutes % 60 ? `${wholeHours} ${minutes.format(fullMinutes % 60)}` : wholeHours;
  };
}

function ActivityBars({ days, locale, duration }) {
  const [selectedDate, setSelectedDate] = useState(null);
  const selected = days.find(day => day.date === selectedDate) ?? days.at(-1);
  const maximum = Math.max(0, ...days.map(day => day.active_seconds));
  const total = days.reduce((sum, day) => sum + day.active_seconds, 0);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: locale === 'vi-VN' ? 'narrow' : 'short', timeZone: 'UTC' });
  const fullDate = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' });
  if (!selected) return <p className="text-sm text-muted">{t('Chưa ghi nhận thời gian học.')}</p>;

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <strong className="text-xl tabular-nums">{duration(total)}</strong>
        <p aria-live="polite" className="text-sm font-semibold text-muted">
          {fullDate.format(new Date(selected.date))} · {duration(selected.active_seconds)}
        </p>
      </div>
      <ol aria-label={t('Thời gian học theo ngày')} className="mt-4 grid grid-cols-7 gap-1 sm:gap-2">
        {days.map(day => {
          const date = new Date(day.date);
          const label = weekday.format(date);
          const active = selected.date === day.date;
          return (
            <li key={day.date} className="min-w-0">
              <button
                type="button"
                aria-pressed={active}
                aria-label={`${label} · ${fullDate.format(date)} · ${duration(day.active_seconds)}`}
                className="flex w-full flex-col items-center gap-2 rounded-lg px-0.5 pt-1 pb-2 text-xs font-semibold hover:bg-white focus-visible:bg-white"
                onClick={() => setSelectedDate(day.date)}
              >
                <span aria-hidden="true" className={cx('flex w-full items-end justify-center border-b border-slate-200', maximum ? 'h-20 sm:h-24' : 'h-10')}>
                  <span
                    className={cx('w-2/3 max-w-8 rounded-t-md', day.active_seconds ? (active ? 'bg-primary' : 'bg-violet-600') : 'bg-slate-300')}
                    style={{ height: day.active_seconds ? `max(4px, ${(day.active_seconds / maximum) * 100}%)` : '2px' }}
                  />
                </span>
                <span className={active ? 'text-primary-hover' : 'text-muted'}>{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {maximum === 0 && <p className="mt-2 text-sm text-muted">{t('Chưa ghi nhận thời gian học.')}</p>}
    </>
  );
}

export default function DashboardActivity() {
  const summary = useResource('/api/users/me/learning-activity/summary');
  const daily = useResource('/api/users/me/learning-activity/daily?days=7');
  const locale = getLocale() === 'en' ? 'en-GB' : 'vi-VN';
  const duration = durationFormatter(locale);
  const dayCount = new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'long' });
  const activity = summary.data;

  return (
    <section aria-labelledby="dashboard-activity-title" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="dashboard-activity-title" className="text-xl font-bold">{t('Thống kê học tập')}</h2>
        <a href="#/activity" className="text-sm font-semibold text-primary-hover hover:underline">{t('Xem hoạt động')}</a>
      </div>
      <ResourceState resource={summary}>
        {activity && (
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 rounded-2xl border border-orange-100 bg-orange-light p-4">
              <dt className="flex flex-wrap items-center gap-2 font-semibold text-primary-hover">
                <Flame size={20} aria-hidden="true" /> {t('Chuỗi ngày hiện tại')}
              </dt>
              <dd className="mt-2 text-3xl font-bold tabular-nums">{dayCount.format(activity.current_streak)}</dd>
              <dt className="mt-2 inline text-sm text-muted">{t('Chuỗi ngày dài nhất')}</dt>{' '}
              <dd className="inline text-sm font-semibold">{dayCount.format(activity.longest_streak)}</dd>
            </div>
            <div className="min-w-0 rounded-2xl border border-indigo-100 bg-indigo-50 p-4">
              <dt className="flex flex-wrap items-center gap-2 font-semibold text-indigo-800">
                <Clock3 size={20} aria-hidden="true" /> {t('Thời gian học hôm nay')}
              </dt>
              <dd className="mt-2 text-3xl font-bold tabular-nums">{duration(activity.today_seconds)}</dd>
              <dt className="mt-2 inline text-sm text-muted">{t('Tuần này')}</dt>{' '}
              <dd className="inline text-sm font-semibold">{duration(activity.weekly_seconds)}</dd>
            </div>
          </dl>
        )}
      </ResourceState>
      <Card>
        <h3 className="mb-3 text-lg font-bold">{t('Thời gian học 7 ngày qua')}</h3>
        <ResourceState resource={daily}>
          {daily.data && (
            <div className="rounded-xl bg-slate-50 px-3 pt-3 pb-2 sm:px-4">
              <ActivityBars days={daily.data.items} locale={locale} duration={duration} />
            </div>
          )}
        </ResourceState>
        {activity && (
          <p className="mt-3 text-xs leading-normal text-muted">
            {t('Một ngày được tính vào chuỗi khi có ít nhất {0} hoạt động học.', [duration(activity.active_day_threshold_seconds)])}
          </p>
        )}
      </Card>
    </section>
  );
}
