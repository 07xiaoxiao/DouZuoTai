import { tr } from '@/context/language/locale';
import { lazy } from 'react';
import { Navigate, createBrowserRouter, redirect, useRouteLoaderData } from 'react-router';
import Loadable from '../layouts/full/shared/loadable/Loadable';
import { roleManagementPath } from '@/lib/role-permissions';
import { Button } from '@/components/ui/button';
import { featurePages, type FeatureGroup } from '@/lib/douyin-features';
import Spinner from '../views/spinner/Spinner';

const FullLayout = Loadable(lazy(() => import('../layouts/full/FullLayout')));
const MediaPage = Loadable(lazy(() => import('../views/pages/media')));
const DouyinOverview = Loadable(lazy(() => import('../views/pages/douyin/Overview')));
const DouyinDevices = Loadable(lazy(() => import('../views/pages/douyin/Devices')));
const DouyinAccounts = Loadable(lazy(() => import('../views/pages/douyin/Accounts')));
const DouyinWorks = Loadable(lazy(() => import('../views/pages/douyin/Works')));
const DouyinWorkDetails = Loadable(lazy(() => import('../views/pages/douyin/WorkDetails')));
const DouyinFeatures = Loadable(lazy(() => import('../views/pages/douyin/Features')));
const DouyinActivity = Loadable(lazy(() => import('../views/pages/douyin/Activity')));
const DouyinSettings = Loadable(lazy(() => import('../views/pages/douyin/Settings')));
const Announcements = Loadable(lazy(() => import('../views/pages/douyin/Announcements')));
const PeoplePage = Loadable(lazy(() => import('../views/pages/people')));
const RecordsPage = Loadable(lazy(() => import('../views/pages/records')));
const RolesPage = Loadable(lazy(() => import('../views/pages/roles')));
const MenusPage = Loadable(lazy(() => import('../views/pages/menus')));
const Login = Loadable(lazy(() => import('../views/auth/auth2/login')));

function FirstPermittedPage() {
  const { readable } = useRouteLoaderData('admin-shell') as { readable: string[] };
  const first = readable.includes('/admin/overview') ? '/admin/overview' : readable[0];
  return first ? <Navigate to={first} replace /> : <p className="text-sm text-muted-foreground">{tr("你的账号暂无可用菜单，请联系管理员。")}</p>;
}

function RouteError() {
  return (
    <main className="grid min-h-svh place-items-center bg-background p-4 text-foreground">
      <section className="grid w-full max-w-sm justify-items-start gap-3 border border-border p-5" role="alert">
        <h1 className="text-base font-semibold">{tr("页面加载失败")}</h1>
        <p className="text-sm text-muted-foreground">{tr("请刷新后重试。")}</p>
        <Button size="sm" className="rounded-none" onClick={() => window.location.reload()}>{tr("刷新")}</Button>
      </section>
    </main>
  );
}

const router = createBrowserRouter([
  { path: '/admin/login/', element: <Login key="login" />, errorElement: <RouteError /> },
  { path: '/admin/register/', element: <Login key="register" registration />, errorElement: <RouteError /> },
  { path: '/auth/auth2/login', element: <Navigate to="/admin/login/" replace /> },
  {
    path: '/',
    id: 'admin-shell',
    element: <FullLayout />,
    hydrateFallbackElement: <Spinner />,
    errorElement: <RouteError />,
    shouldRevalidate: ({ currentUrl, nextUrl, defaultShouldRevalidate }) =>
      currentUrl.pathname !== nextUrl.pathname || defaultShouldRevalidate,
    loader: async ({ request }) => {
      const session = await fetch('/api/local-admin/session', { signal: request.signal });
      if (session.status === 204) {
        const nickname = session.headers.get('X-FrameDock-Nickname');
        const readable = session.headers.get('X-FrameDock-Readable-Menus')?.split(',').filter(Boolean) ?? [roleManagementPath];
        const modifiable = session.headers.get('X-FrameDock-Modifiable-Menus')?.split(',').filter(Boolean) ?? [];
        const deletable = session.headers.get('X-FrameDock-Deletable-Menus')?.split(',').filter(Boolean) ?? [];
        return { nickname: nickname ? decodeURIComponent(nickname) : tr("管理员"), readable, modifiable, deletable };
      }
      if (session.status === 401) return redirect('/admin/login/');
      throw new Response(tr("暂时无法验证登录状态，请刷新重试。"), { status: 503 });
    },
    children: [
      { index: true, element: <FirstPermittedPage /> },
      { path: '/admin/overview', element: <DouyinOverview />, handle: { fullWidthList: true } },
      { path: '/admin/devices', element: <DouyinDevices />, handle: { fullWidthList: true } },
      { path: '/admin/douyin-accounts', element: <DouyinAccounts />, handle: { fullWidthList: true } },
      { path: '/admin/works', element: <DouyinWorks />, handle: { fullWidthList: true } },
      { path: featurePages.detail.path, element: <DouyinWorkDetails />, handle: { fullWidthList: true } },
      { path: featurePages.comments.path, loader: ({ request }) => {
        const params = new URL(request.url).searchParams;
        const operation = params.get('op');
        if (operation && !params.has('commentOp')) params.set('commentOp', operation);
        params.delete('op');
        return redirect(`${featurePages.detail.path}${params.size ? '?' + params : ''}`);
      } },
      ...Object.entries(featurePages).filter(([group]) => group !== 'detail' && group !== 'comments').map(([group, page]) => ({ path: page.path,
        element: <DouyinFeatures key={group} group={group as FeatureGroup} />, handle: { fullWidthList: true } })),
      { path: '/admin/install', loader: ({ request }) => {
        const params = new URL(request.url).searchParams;
        params.set('setup', '1');
        return redirect('/admin/devices?' + params);
      } },
      { path: '/admin/media', element: <MediaPage />, handle: { fullWidthList: true } },
      { path: '/admin/settings', element: <DouyinSettings />, handle: { fullWidthList: true } },
      { path: '/admin/announcements', element: <Announcements />, handle: { fullWidthList: true } },
      { path: '/admin/users', element: <PeoplePage key="users" kind="users" />, handle: { fullWidthList: true } },
      { path: '/admin/roles', element: <RolesPage />, handle: { fullWidthList: true } },
      { path: '/admin/menus', element: <MenusPage />, handle: { fullWidthList: true } },
      { path: '/admin/records/installations', element: <DouyinActivity key="installation" kind="installation" />, handle: { fullWidthList: true } },
      { path: '/admin/records/device-status', element: <DouyinActivity key="status" kind="status" />, handle: { fullWidthList: true } },
      { path: '/admin/records/operations', element: <RecordsPage key="operations" kind="operations" />, handle: { fullWidthList: true } },
      { path: '/admin/records/douyin-operations', element: <DouyinActivity key="douyin-operations" kind="operations" />, handle: { fullWidthList: true } },
      { path: '*', element: <FirstPermittedPage /> },
    ],
  },
]);

export default router;
