import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, ChevronRight, Trophy } from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { api } from '../api/client.js';
import { ASSETS, Badge, Button, Card, Progress, dateTime, useResource } from '../components/UI.jsx';
import { t } from '../lib/i18n.js';
import { greeting, learningSummary, LEVELS, nextUnfinishedLesson, selectContinueCourse } from '../lib/learning.js';
import DashboardActivity from './DashboardActivity.jsx';
import { ResourceState } from './UserFeatures.jsx';

function Welcome({ user, enrolled }) {
  const courses = enrolled.data?.items;
  const course = selectContinueCourse(courses?.filter(item => item.completed_lessons < item.total_lessons));
  const courseId = course?.course_id;
  const completed = course?.completed_lessons;
  const [next, setNext] = useState(null);

  useEffect(() => {
    if (!courseId) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    api(`/api/courses/${courseId}/lessons`, options).then(async ({ items }) => {
      const details = await Promise.all(items.map(item => api(`/api/lessons/${item.id}`, options)));
      if (!controller.signal.aborted) {
        setNext({ courseId, completed, lesson: nextUnfinishedLesson(details.map(item => item.lesson)) });
      }
    }).catch(() => {
      // The course remains available as the destination if a lesson lookup fails.
      if (!controller.signal.aborted) setNext(null);
    });
    return () => controller.abort();
  }, [courseId, completed]);

  const lesson = next?.courseId === courseId && next?.completed === completed ? next?.lesson : null;
  const firstName = user.display_name.trim().split(/\s+/).at(-1);
  const action = courseId
    ? { href: lesson ? `#/lessons/${lesson.id}` : `#/courses/${courseId}`, label: 'Continue Learning' }
    : courses?.length === 0
      ? { href: '#/courses', label: 'Explore Courses' }
      : { href: '#/my-learning', label: 'My Courses' };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 rounded-2xl border border-orange-100 bg-linear-to-r from-orange-light via-white to-orange-light px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-x-5 sm:px-6">
      <div className="min-w-0">
        <h1 className="break-words text-2xl font-bold leading-tight tracking-tight text-navy sm:text-[32px]">
          {t(greeting())}, {firstName || t('bạn')}!
        </h1>
        {course && <p className="mt-1 break-words text-sm text-muted">{t(course.title)}</p>}
      </div>
      <img src={ASSETS.logo} alt="" width="76" height="68" className="h-14 w-16 object-contain sm:h-16 sm:w-[76px]" />
      <Button href={action.href} className="col-span-2 justify-self-start sm:col-span-1">
        {t(action.label)} <ArrowRight size={17} aria-hidden="true" />
      </Button>
    </div>
  );
}

function CardHeading({ title, href, link = 'Xem tất cả' }) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 className="text-lg font-bold sm:text-xl">{t(title)}</h2>
      {href && <a href={href} className="text-sm font-semibold text-primary-hover hover:underline">{t(link)}</a>}
    </div>
  );
}

function OverallProgress({ enrolled }) {
  const summary = learningSummary(enrolled.data?.items);
  return (
    <Card>
      <CardHeading title="Tiến độ học tập" href="#/progress" link="Xem tiến độ học tập" />
      <ResourceState resource={enrolled}>
        {summary.courses === 0 ? (
          <p className="text-sm text-muted">{t('Chưa có khóa học để theo dõi tiến độ.')}</p>
        ) : (
          <>
            {summary.total > 0 ? (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold text-muted">
                    {t('{0}/{1} bài học hoàn thành', [summary.completed, summary.total])}
                  </p>
                  <strong className="text-2xl font-bold tabular-nums text-primary-hover">{summary.percent}%</strong>
                </div>
                <Progress value={summary.percent} label={t('Tiến độ tổng')} className="mt-3 h-3" />
              </>
            ) : (
              <p className="text-sm text-muted">{t('Các khóa đã đăng ký chưa có bài học.')}</p>
            )}
            <dl className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-emerald-50 p-3">
                <dt className="text-sm font-semibold text-emerald-800">{t('Khóa đã hoàn thành')}</dt>
                <dd className="mt-1 text-xl font-bold tabular-nums">{summary.finishedCourses}</dd>
              </div>
              <div className="rounded-xl bg-indigo-50 p-3">
                <dt className="text-sm font-semibold text-indigo-800">{t('Khóa chưa hoàn thành')}</dt>
                <dd className="mt-1 text-xl font-bold tabular-nums">{summary.courses - summary.finishedCourses}</dd>
              </div>
            </dl>
          </>
        )}
      </ResourceState>
    </Card>
  );
}

function MyCoursesCard({ enrolled }) {
  const items = enrolled.data?.items ?? [];
  const visible = [...items].sort((a, b) => Number(a.progress_percent === 100) - Number(b.progress_percent === 100)).slice(0, 3);
  return (
    <Card>
      <CardHeading title="My Courses" href={items.length ? '#/my-learning' : undefined} />
      <ResourceState resource={enrolled}>
        {items.length === 0 ? (
          <div className="space-y-2">
            <p className="text-sm text-muted">{t('Bạn chưa đăng ký khóa học nào.')}</p>
            <a href="#/courses" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-hover hover:underline">
              {t('Explore Courses')} <ArrowRight size={16} aria-hidden="true" />
            </a>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {visible.map(course => (
              <li key={course.course_id} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-3 py-3 first:pt-0 last:pb-0">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-800">
                  <BookOpen size={20} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <a href={`#/courses/${course.course_id}`} className="flex min-w-0 items-center justify-between gap-2 rounded-sm font-bold hover:text-primary-hover hover:underline">
                    <span className="min-w-0 break-words">{t(course.title)}</span>
                    <ChevronRight size={17} className="shrink-0 text-primary-hover" aria-hidden="true" />
                  </a>
                  {course.total_lessons > 0 ? (
                    <>
                      <p className="mt-1 text-xs text-muted">{t('{0}/{1} bài học hoàn thành', [course.completed_lessons, course.total_lessons])}</p>
                      <Progress className="mt-2" value={course.progress_percent} label={t('Tiến độ {0}', [course.title])} />
                    </>
                  ) : (
                    <p className="mt-1 text-xs text-muted">{t('Chưa có bài học.')}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </ResourceState>
    </Card>
  );
}

function RecentResults({ results }) {
  const attempts = results.data?.items ?? [];
  return (
    <Card>
      <CardHeading title="Recent results" href={attempts.length ? '#/results' : undefined} />
      <ResourceState resource={results}>
        {attempts.length === 0 ? (
          <div className="space-y-2">
            <p className="text-sm text-muted">{t('Bạn chưa có kết quả bài kiểm tra.')}</p>
            <a href="#/quizzes" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-hover hover:underline">
              {t('Quizzes')} <ArrowRight size={16} aria-hidden="true" />
            </a>
          </div>
        ) : (
          <ul className="space-y-2">
            {attempts.slice(0, 3).map(item => (
              <li key={item.id}>
                <a href={`#/results?quiz=${item.quiz_id}`} className="flex min-w-0 items-center gap-2.5 rounded-xl border border-border px-3 py-2.5 hover:bg-slate-50">
                  <Trophy size={19} className="shrink-0 text-primary-hover" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <strong className="block break-words text-sm">{t(item.title)}</strong>
                    <span className="text-xs text-muted">{dateTime(item.submitted_at)}</span>
                  </span>
                  <strong className="shrink-0 rounded-lg bg-orange-light px-2 py-1 text-xs tabular-nums text-primary-hover">
                    {item.score}/{item.max_score}
                  </strong>
                </a>
              </li>
            ))}
          </ul>
        )}
      </ResourceState>
    </Card>
  );
}

function LearningProfile({ user }) {
  return (
    <Card>
      <CardHeading title="Hồ sơ học tập" href="#/profile" link="Cập nhật hồ sơ" />
      <dl className="space-y-3 text-sm">
        <div>
          <dt className="text-muted">{t('Trình độ tự đánh giá')}</dt>
          <dd className="mt-1 font-semibold">
            {user.self_assessed_level
              ? `${user.self_assessed_level} — ${t(LEVELS.find(item => item.code === user.self_assessed_level)?.name || user.self_assessed_level)}`
              : t('Chưa xác định')}
          </dd>
        </div>
        <div>
          <dt className="text-muted">{t('Ngôn ngữ quan tâm')}</dt>
          <dd className="mt-1 flex flex-wrap gap-2">
            {user.language_preferences.length
              ? user.language_preferences.map(item => <Badge key={item.language_code}>{item.language_code} · {item.level}</Badge>)
              : <span>{t('Chưa chọn ngôn ngữ')}</span>}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const enrolled = useResource('/api/enrollments/my-courses');
  const results = useResource('/api/quizzes/my-results');
  return (
    <div className="space-y-5 sm:space-y-6">
      <Welcome user={user} enrolled={enrolled} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.5fr)] sm:gap-6">
        <div className="min-w-0 space-y-5">
          <DashboardActivity />
          <OverallProgress enrolled={enrolled} />
        </div>
        <aside aria-label={t('Khóa học và kết quả của bạn')} className="grid min-w-0 content-start gap-4 md:grid-cols-2 xl:grid-cols-1">
          <MyCoursesCard enrolled={enrolled} />
          <RecentResults results={results} />
          <LearningProfile user={user} />
        </aside>
      </div>
    </div>
  );
}
