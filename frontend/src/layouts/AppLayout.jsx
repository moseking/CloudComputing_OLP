import LanguageSelect from '../components/LanguageSelect.jsx';
import { NotificationBell } from '../pages/UserFeatures.jsx';
import { t } from '../lib/i18n.js';
import { brandAccessibleName, accountAccessibleName } from '../lib/accessibility.js';
import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleUserRound,
  Crown,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Pencil,
  PlayCircle,
  Search,
  Settings2,
  ShieldCheck,
  Trophy,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import {
  ASSETS,
  Avatar,
  Button,
  Modal,
  cx,
  navigate,
} from '../components/UI.jsx';
import { useAuth } from '../auth.jsx';
const navigation = [
  {
    label: 'Tổng quan học tập',
    href: '/',
    icon: LayoutDashboard,
    active: (path) => path === '/',
  },
  {
    label: 'Courses',
    href: '/courses',
    icon: BookOpen,
    active: (path) => path.startsWith('/courses'),
  },
  {
    label: 'Learn',
    href: '/learn',
    icon: PlayCircle,
    active: (path, query) =>
      (path === '/learn' && query.get('section') !== 'practice') ||
      path.startsWith('/lessons/'),
  },
  {
    label: 'Practice',
    href: '/learn?section=practice',
    icon: Pencil,
    active: (path, query) =>
      path === '/learn' && query.get('section') === 'practice',
  },
  {
    label: 'Quizzes',
    href: '/quizzes',
    icon: Trophy,
    active: (path) => path.startsWith('/quizzes'),
  },
  {
    label: 'Progress',
    href: '/progress',
    icon: TrendingUp,
    active: (path) => path === '/progress' || path === '/results',
  },
  {
    label: 'My Courses',
    href: '/my-learning',
    icon: Layers,
    active: (path) => path === '/my-learning',
  },
  {
    label: 'Profile',
    href: '/profile',
    icon: CircleUserRound,
    active: (path) => path === '/profile',
  },
];
const adminNavigation = [
  { label: 'Tổng quan', href: '/admin/overview', icon: LayoutDashboard, active: (path) => path === '/' || path === '/admin/overview' },
  { label: 'Quản trị nội dung', href: '/admin', icon: ShieldCheck, active: (path) => path === '/admin' },
  { label: 'Giao dịch', href: '/admin/payments', icon: Wallet, active: (path) => path === '/admin/payments' || path === '/payments' },
];
export function Brand({ dark = false, collapsed = false }) {
  return (
    <a
      href="#/"
      aria-label={brandAccessibleName(collapsed)}
      className={cx(
        'flex items-center gap-2.5',
        dark ? 'text-white' : 'text-navy',
      )}
    >
      <img
        src={ASSETS.logo}
        alt=""
        aria-hidden="true"
        width="72"
        height="58"
        className={cx(
          'shrink-0 object-contain',
          collapsed ? 'h-12 w-14' : 'h-16 w-19',
        )}
      />
      {t(
        !collapsed && (
          <span>
            <strong className="block text-[29px] font-bold leading-none tracking-wide">
              {t('OELP')}
            </strong>{' '}
            <span
              className={cx(
                'mt-1.5 block text-[10px] leading-snug tracking-wide',
                dark ? 'text-slate-200' : 'text-muted',
              )}
            >
              {t('Online English')}{' '}
              <br />
              {t('Learning Platform')}
            </span>
          </span>
        ),
      )}
    </a>
  );
}
const plusDismissalKey = 'oelp.sidebar.plus-dismissed';

function Sidebar({ route, user, collapsed, onCollapse, onClose, plusDismissed, onDismissPlus }) {
  const plusLink = useRef(null);
  const isAdmin = user.role === 'admin';
  const accountHref = isAdmin ? '#/sessions' : '#/profile';
  const showPlusCard = !collapsed && !plusDismissed;

  function dismissPlus() {
    plusLink.current?.focus({ preventScroll: true });
    onDismissPlus();
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-linear-to-br from-navy to-dark-navy text-white">
      <div
        className={cx(
          'flex shrink-0 items-center justify-between gap-1',
          collapsed ? 'px-3 py-5' : 'px-4 py-5',
        )}
      >
        <Brand dark collapsed={collapsed} />
        {t(
          onClose && (
            <button
              onClick={onClose}
              aria-label={t('Đóng điều hướng')}
              className="rounded-lg p-2 text-slate-200 hover:bg-white/10"
            >
              <X size={20} />
            </button>
          ),
        )}
      </div>
      <div className="sidebar-wave h-5 shrink-0 bg-orange" />
      <div
        className={cx(
          'sidebar-scroll min-h-0 flex-1 overflow-y-auto overscroll-y-contain py-3',
          collapsed ? 'px-3' : 'px-4',
        )}
      >
        <nav aria-label={t('Điều hướng chính')} className="space-y-1">
          {t(
            (isAdmin ? adminNavigation : navigation).map(({ label, href, icon: Icon, active }) => (
              <a
                key={label}
                href={`#${href}`}
                onClick={onClose}
                title={t(collapsed ? t(label) : t(undefined))}
                aria-current={
                  active(route.path, route.query) ? 'page' : undefined
                }
                className={cx(
                  'flex min-h-11 items-center gap-3 rounded-xl px-3.5 transition-colors',
                  isAdmin ? 'text-sm font-semibold' : 'text-sm font-medium',
                  active(route.path, route.query)
                    ? 'bg-orange text-white shadow-orange'
                    : 'text-slate-200 hover:bg-white/8 hover:text-white',
                  collapsed && 'justify-center px-0',
                )}
              >
                <Icon size={21} strokeWidth={1.7} className="shrink-0" />
                <span className={collapsed ? 'sr-only' : ''}>{t(label)}</span>
              </a>
            )),
          )}
          {!isAdmin && <>
          <div className="my-4 border-t border-white/10" />
          {[['/recent-lessons','Bài học gần đây'],['/activity','Hoạt động học tập'],['/leaderboard','Bảng hoạt động cộng đồng'],['/notifications','Thông báo'],['/sessions','Phiên đăng nhập']].map(([href,label]) => <a key={href} href={`#${href}`} onClick={onClose} aria-current={route.path===href?'page':undefined} title={t(label)} className={cx('flex min-h-11 items-center gap-3 rounded-xl px-3.5 text-sm transition hover:bg-white/8',route.path===href?'bg-orange text-white':'text-slate-200',collapsed&&'justify-center px-0')}><BookOpen size={20}/><span className={collapsed?'sr-only':''}>{t(label)}</span></a>)}
          <a
            href="#/payments"
            onClick={onClose}
            title={t('Giao dịch')}
            className={cx(
              'flex min-h-11 items-center gap-3 rounded-xl px-3.5 text-sm transition hover:bg-white/8',
              route.path === '/payments'
                ? 'bg-white/12 text-white'
                : 'text-slate-300',
              collapsed && 'justify-center px-0',
            )}
          >
            <Wallet size={20} />
            <span className={collapsed ? 'sr-only' : ''}>{t('Giao dịch')}</span>
          </a>
          <div
            className={cx(
              'mt-3',
              showPlusCard && 'rounded-2xl border border-white/15 bg-white/6 p-4',
            )}
          >
            {showPlusCard && (
              <>
                <div className="flex items-center gap-2">
                  <Crown size={22} aria-hidden="true" className="shrink-0 text-amber-300" />
                  <strong className="flex-1 text-lg">{t('OELP Plus')}</strong>
                  <button
                    type="button"
                    onClick={dismissPlus}
                    aria-label={t('Ẩn thẻ OELP Plus')}
                    className="grid size-9 shrink-0 place-items-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
                  >
                    <X size={17} aria-hidden="true" />
                  </button>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  {t('Thêm nhiều hành trình học thú vị. Hãy đón chờ!')}
                </p>
              </>
            )}
            <a
              ref={plusLink}
              href="#/plus"
              onClick={onClose}
              title={collapsed ? t('OELP Plus') : undefined}
              aria-current={route.path === '/plus' ? 'page' : undefined}
              className={cx(
                'flex min-h-11 items-center gap-3 text-sm font-medium transition-colors',
                showPlusCard
                  ? 'mt-3 justify-center rounded-full bg-orange px-3 text-white hover:bg-primary-hover'
                  : 'rounded-xl text-slate-200 hover:bg-white/8',
                !showPlusCard && (collapsed ? 'justify-center' : 'px-3.5'),
                !showPlusCard && route.path === '/plus' && 'bg-orange text-white',
              )}
            >
              {!showPlusCard && <Crown size={20} aria-hidden="true" className="shrink-0 text-amber-300" />}
              <span className={collapsed ? 'sr-only' : undefined}>
                {t(showPlusCard ? 'Xem OELP Plus' : 'OELP Plus')}
              </span>
              {showPlusCard && <ArrowRight size={14} aria-hidden="true" />}
            </a>
          </div>
          </>}
        </nav>
      </div>
      <div
        className={cx(
          'flex shrink-0 items-center gap-3 border-t border-white/10 p-4',
          collapsed && 'justify-center px-1',
        )}
      >
        <a href={accountHref} onClick={onClose}>
          <Avatar src={user.avatar_url} name={user.display_name} />
        </a>
        {t(
          !collapsed && (
            <>
              <div className="min-w-0 flex-1">
                <p
                  className="truncate text-sm font-semibold"
                  title={t(user.display_name)}
                >
                  {t(user.display_name)}
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  {t(user.role === 'admin' ? t('Admin') : t('Learner'))}
                </p>
              </div>
              <a
                href={accountHref}
                aria-label={t(isAdmin ? 'Phiên đăng nhập' : 'Hồ sơ và cài đặt')}
                onClick={onClose}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10"
              >
                <Settings2 size={19} />
              </a>
            </>
          ),
        )}
      </div>
      {t(
        onCollapse && (
          <button
            onClick={onCollapse}
            aria-label={t(
              collapsed ? t('Mở rộng sidebar') : t('Thu gọn sidebar'),
            )}
            className="hidden min-h-9 shrink-0 items-center justify-center border-t border-white/8 text-slate-400 hover:bg-white/5 lg:flex"
          >
            {t(
              collapsed ? (
                <ChevronRight size={17} />
              ) : (
                <ChevronLeft size={17} />
              ),
            )}
          </button>
        ),
      )}
    </div>
  );
}
export default function AppLayout({ children, route }) {
  const { user, logout } = useAuth();
  const isAdmin = user.role === 'admin';
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [plusDismissed, setPlusDismissed] = useState(() => {
    try {
      return localStorage.getItem(plusDismissalKey) === '1';
    } catch {
      return false;
    }
  });
  const [modal, setModal] = useState(null);
  const [search, setSearch] = useState('');

  function dismissPlus() {
    setPlusDismissed(true);
    try {
      localStorage.setItem(plusDismissalKey, '1');
    } catch {
      // The card stays hidden for this visit when browser storage is unavailable.
    }
  }

  function submit(event) {
    event.preventDefault();
    navigate(`/courses?q=${encodeURIComponent(search.trim())}`);
  }
  return (
    <div className={cx('min-h-dvh bg-background', isAdmin && 'admin-workspace')}>
      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-40 hidden transition-[width] lg:block',
          collapsed ? 'w-[88px]' : 'w-[244px]',
        )}
      >
        <Sidebar
          route={route}
          user={user}
          collapsed={collapsed}
          onCollapse={() => setCollapsed((value) => !value)}
          plusDismissed={plusDismissed}
          onDismissPlus={dismissPlus}
        />
      </aside>
      <Modal
        open={drawer}
        title={t('Điều hướng OELP')}
        drawer
        onClose={() => setDrawer(false)}
      >
        <Sidebar
          route={route}
          user={user}
          onClose={() => setDrawer(false)}
          plusDismissed={plusDismissed}
          onDismissPlus={dismissPlus}
        />
      </Modal>
      <div
        className={cx(
          'flex min-h-dvh min-w-0 flex-col lg:transition-[margin]',
          collapsed ? 'lg:ml-[88px]' : 'lg:ml-[244px]',
        )}
      >
        <header className="sticky top-0 z-30 grid grid-cols-[auto_minmax(0,1fr)] min-h-20 items-center gap-3 py-3 sm:flex sm:py-0 border-b border-border/70 bg-background/95 px-4 backdrop-blur-sm sm:px-6 xl:px-7">
          <button
            onClick={() => setDrawer(true)}
            aria-label={t('Mở điều hướng')}
            className="rounded-xl border border-border bg-white p-2.5 lg:hidden"
          >
            <Menu size={21} />
          </button>
          {!isAdmin && <form
            onSubmit={submit}
            role="search"
            className="col-span-2 row-start-2 flex min-w-0 flex-1 items-center gap-3 rounded-full border border-border bg-white px-4 py-2.5 shadow-card sm:max-w-xl"
          >
            <Search size={21} className="shrink-0 text-navy" />
            <input
              aria-label={t('Tìm kiếm khóa học')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Tìm khóa học, trình độ, chủ đề…')}
              maxLength={150}
              className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
            />
            <button
              aria-label={t('Tìm kiếm')}
              type="submit"
              className="hidden text-xs font-semibold text-primary-hover sm:block"
            >
              {t('Tìm')}
            </button>
          </form>}
          <div className="col-start-2 row-start-1 ml-auto flex shrink-0 items-center gap-2 sm:gap-4">
            <span className="hidden items-center gap-2 rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-muted xl:flex">
              {isAdmin ? <ShieldCheck size={17} className="text-orange" /> : <BookOpen size={17} className="text-orange" />}
              {t(isAdmin ? 'Không gian quản trị' : 'My learning space')}
            </span>
            <LanguageSelect />
            {!isAdmin && <NotificationBell />}
            <button
              aria-label={accountAccessibleName(user.display_name)}
              onClick={() => setModal('account')}
              className="flex items-center gap-1 rounded-full"
            >
              <Avatar src={user.avatar_url} name={user.display_name} className="size-9" />
              <ChevronDown size={15} className="hidden sm:block" />
            </button>
          </div>
        </header>
        <main
          key={`${route.location}-${user.id}`}
          className={cx('mx-auto w-full min-w-0 max-w-[1580px] px-4 pb-10 pt-5 sm:px-6 xl:px-7', isAdmin && 'text-base')}
        >
          {t(children)}
        </main>
        <footer className="mx-4 mt-auto border-t border-border py-4 text-xs text-muted sm:mx-6 xl:mx-7">
          <span>{t('© OELP · Online English Learning Platform')}</span>
        </footer>
      </div>
      <Modal
        open={Boolean(modal)}
        title={t(
          modal === 'plus'
            ? t('OELP Plus đang được phát triển')
            : modal === 'notifications'
              ? t('Thông báo')
              : t('Tài khoản của bạn'),
        )}
        onClose={() => setModal(null)}
      >
        {t(
          modal === 'plus' ? (
            <>
              <p className="text-sm leading-relaxed text-muted">
                {t(
                  'OELP chưa có gói thuê bao Plus. Các khóa học trả phí hiện dùng thanh toán mô phỏng riêng từng khóa; không có phí thật được thu.',
                )}
              </p>
              <Button
                href="#/courses"
                onClick={() => setModal(null)}
                className="mt-5"
              >
                {t('Khám phá khóa học')}
              </Button>
            </>
          ) : modal === 'notifications' ? (
            <p className="text-sm leading-relaxed text-muted">
              {t(
                'Trung tâm thông báo đang được phát triển. Tiến độ, kết quả Quiz và trạng thái giao dịch hiện được cập nhật tại từng trang tương ứng.',
              )}
            </p>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <Avatar src={user.avatar_url} name={user.display_name} />
                <div className="min-w-0">
                  <p className="break-words font-semibold">
                    {t(user.display_name)}
                  </p>
                  <p className="break-all text-xs text-muted">
                    {t(user.email)}
                  </p>
                </div>
              </div>
              {isAdmin && (
                <Button href="#/change-email" variant="secondary" onClick={() => setModal(null)} className="w-full">
                  {t('Đổi email')}
                </Button>
              )}
              <Button
                href={isAdmin ? '#/sessions' : '#/profile'}
                variant="secondary"
                onClick={() => setModal(null)}
                className="w-full"
              >
                <CircleUserRound size={17} />
                {t(isAdmin ? 'Phiên đăng nhập' : 'Hồ sơ')}
              </Button>
              <Button
                variant="soft"
                className="w-full"
                onClick={() => {
                  setModal(null);
                  logout();
                }}
              >
                <LogOut size={17} />
                {t('Đăng xuất')}
              </Button>
            </div>
          ),
        )}
      </Modal>
    </div>
  );
}
export function PublicLayout({ children, location }) {
  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Brand />
          <nav
            aria-label={t('Điều hướng khách')}
            className="hidden items-center gap-7 text-sm font-medium text-muted md:flex"
          >
            <a href="#/" className="hover:text-primary-hover">
              {t('Trang chủ')}
            </a>
            <a href="#/courses" className="hover:text-primary-hover">
              {t('Khóa học')}
            </a>
          </nav>
          <div className="flex items-center gap-3 text-sm">
            <LanguageSelect />
            <a href="#/login" className="font-medium hover:text-primary-hover">
              {t('Đăng nhập')}
            </a>
            <Button
              href="#/register"
              className="min-h-10 rounded-full px-4 py-2"
            >
              {t('Đăng ký')}
            </Button>
          </div>
        </div>
      </header>
      <main
        key={location}
        className="mx-auto max-w-[1320px] px-4 py-7 sm:px-6 lg:py-9"
      >
        {t(children)}
      </main>
      <footer className="mt-8 border-t border-border bg-white">
        <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-4 px-5 py-6">
          <div>
            <p className="font-bold text-navy">{t('OELP')}</p>
            <p className="mt-1 text-xs text-muted">
              {t('Học tiếng Anh. Mở rộng thế giới của bạn.')}
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
