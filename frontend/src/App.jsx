import { t, useLanguage } from './lib/i18n.js';
import React, { lazy, Suspense, useEffect } from 'react';
import { AuthProvider, useAuth } from './auth.jsx';
import { message } from './api/client.js';
import {
  AccessDenied,
  Button,
  Empty,
  ErrorBox,
  PageTitle,
  Loading,
  SignInRequired,
} from './components/UI.jsx';
import useHashRoute from './hooks/useHashRoute.js';
import AppLayout, { PublicLayout } from './layouts/AppLayout.jsx';
import Home from './pages/Home.jsx';
import { CourseDetail, Courses, MyLearning } from './pages/Courses.jsx';
import { AccountForm, Profile } from './pages/Account.jsx';
import { Lesson, Quiz, Results } from './pages/Learning.jsx';
import Library from './pages/Library.jsx';
import ProgressPage from './pages/Progress.jsx';
import Admin from './pages/Admin.jsx';
import AdminPayments from './pages/AdminPayments.jsx';
import { RecentLessons, ActivityPanel, Leaderboard, Notifications, Sessions, Plus } from './pages/UserFeatures.jsx';
import UserSecurity from './pages/UserSecurity.jsx';
import RegistrationEmail from './pages/RegistrationEmail.jsx';
const AdminOverview = lazy(() => import('./pages/AdminOverview.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Payments = lazy(() => import('./pages/Payments.jsx'));
const securityModes = { '/forgot-password': 'forgot', '/reset-password': 'reset', '/verify-email': 'verify', '/change-email': 'email' };
const registrationEmailRoutes = ['/verify-registration-email', '/resend-verification'];
const adminRoutes = ['/admin', '/admin/overview', '/admin/payments'];
const adminWorkspaceRoutes = [
  '/', '/login', '/register', ...adminRoutes, '/payments', '/sessions',
  ...registrationEmailRoutes, ...Object.keys(securityModes),
];

function Shell() {
  const { user, loading, sessionNotice, bootstrapError, retryBootstrap, logout } = useAuth();
  const route = useHashRoute();
  const { path, query } = route;
  const isAdmin = user?.role === 'admin';
  const leaveLearnerRoute = isAdmin && !adminWorkspaceRoutes.includes(path);
  useEffect(() => {
    if (leaveLearnerRoute) window.location.replace('#/admin/overview');
  }, [leaveLearnerRoute, path]);
  const course = path.match(/^\/courses\/(\d+)$/);
  const lesson = path.match(/^\/lessons\/(\d+)$/);
  const quiz = path.match(/^\/quizzes\/(\d+)$/);
  const protectedRoute =
    [
      '/profile', '/recent-lessons', '/activity', '/leaderboard', '/notifications', '/sessions', '/change-email',
      '/my-learning',
      '/results',
      '/payments',
      '/learn',
      '/quizzes',
      '/progress',
      ...adminRoutes,
    ].includes(path) ||
    lesson ||
    quiz;
  let page;
  if (loading)
    return (
      <div className="mx-auto max-w-5xl p-8">
        <Loading />
      </div>
    );
  if (bootstrapError)
    return (
      <PublicLayout location={route.location}>
        <div className="mx-auto max-w-xl py-8">
          <PageTitle title={t('Không thể xác minh phiên đăng nhập')}>
            {t('Phiên đăng nhập vẫn được giữ. Thử lại khi có kết nối.')}
          </PageTitle>
          <ErrorBox onRetry={retryBootstrap}>{t(message(bootstrapError))}</ErrorBox>
          <Button type="button" variant="ghost" className="mt-4" onClick={logout}>
            {t('Đăng xuất')}
          </Button>
        </div>
      </PublicLayout>
    );
  if (protectedRoute && !user) page = <SignInRequired returnTo={route.location} sessionNotice={sessionNotice} />;
  else if (leaveLearnerRoute) page = <Loading />;
  else if (adminRoutes.includes(path) && !isAdmin) page = <AccessDenied />;
  else if (path === '/admin') page = <Admin />;
  else if (path === '/admin/overview' || (isAdmin && path === '/'))
    page = <Suspense fallback={<Loading />}><AdminOverview /></Suspense>;
  else if (path === '/admin/payments' || (isAdmin && path === '/payments')) page = <AdminPayments />;
  else if (path === '/') page = user ? <Suspense fallback={<Loading />}><Dashboard /></Suspense> : <Home />;
  else if (path === '/courses')
    page = (
      <Courses
        initialQuery={query.get('q')}
        initialLevel={query.get('level')}
      />
    );
  else if (course) page = <CourseDetail id={course[1]} />;
  else if (path === '/register' || path === '/login')
    page = user ? (
      <Empty
        title={t('Bạn đã đăng nhập')}
        action={<Button href="#/">{t('Về Dashboard')}</Button>}
      >
        {!isAdmin && t('Tiếp tục hành trình học của bạn.')}
      </Empty>
    ) : (
      <AccountForm key={path} register={path === '/register'} returnTo={query.get('returnTo')} />
    );
  else if (path === '/recent-lessons') page = <RecentLessons />;
  else if (path === '/activity') page = <ActivityPanel />;
  else if (path === '/leaderboard') page = <Leaderboard />;
  else if (path === '/notifications') page = <Notifications />;
  else if (path === '/sessions') page = <Sessions />;
  else if (path === '/plus') page = <Plus />;
  else if (registrationEmailRoutes.includes(path)) page = <RegistrationEmail key={path} resend={path === '/resend-verification'} token={query.get('token')} />;
  else if (securityModes[path]) page = <UserSecurity key={path} mode={securityModes[path]} token={query.get('token')} />;
  else if (path === '/profile') page = <Profile />;
  else if (path === '/my-learning') page = <MyLearning />;
  else if (path === '/learn') page = <Library section={query.get('section')} />;
  else if (path === '/quizzes') page = <Library quizzes />;
  else if (path === '/progress') page = <ProgressPage />;
  else if (lesson)
    page = <Lesson id={lesson[1]} initialSection={query.get('section')} />;
  else if (quiz) page = <Quiz id={quiz[1]} />;
  else if (path === '/results') page = <Results quizId={query.get('quiz')} />;
  else if (path === '/payments')
    page = <Suspense fallback={<Loading />}>
      <Payments initialCourse={query.get('course')} paymentId={query.get('transaction')} />
    </Suspense>;
  else
    page = (
      <Empty
        title={t('Không tìm thấy trang')}
        action={<Button href="#/">{t('Về trang chủ')}</Button>}
      >
        {t('Đường dẫn này chưa có trên OELP.')}
      </Empty>
    );
  if (registrationEmailRoutes.includes(path) || (securityModes[path] && path !== '/change-email')) return <PublicLayout location={route.location}>{page}</PublicLayout>;
  return user ? (
    <AppLayout route={route}>{t(page)}</AppLayout>
  ) : (
    <PublicLayout location={route.location}>{t(page)}</PublicLayout>
  );
}
export default function App() {
  useLanguage();
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}
