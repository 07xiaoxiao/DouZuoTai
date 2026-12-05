import { tr } from '@/context/language/locale';
import { useEffect, useLayoutEffect, useMemo, useRef, type FC, type ReactElement } from 'react';
import SimpleBar from 'simplebar-react';
import 'simplebar-react/dist/simplebar.min.css';
import { useSWRConfig } from 'swr';
import Sidebar from './vertical/sidebar/Sidebar';
import Header from './vertical/header/Header';
import ProfileMenu from './vertical/header/Profile';
import { DashboardSearch } from './vertical/header/Search';
import { editableMenus, resolveManagementMenu } from './vertical/sidebar/management-menu';
import { useMenuSettings } from '@/lib/use-menu-settings';
import { SidebarInset, SidebarProvider } from 'src/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { cn } from 'src/lib/utils';
import { Link, Outlet, useLoaderData, useLocation, useMatches } from 'react-router';
import { useDesktopFrame } from '@/hooks/use-desktop-frame';
import { desktopRequest, hasScopedDesktopDevices, isDesktopClient } from '@/lib/desktop-bridge';
import { featurePages } from '@/lib/douyin-features';

const menuPaths = new Set(editableMenus.filter(({ id }) => id.startsWith('/')).map(({ id }) => id));
function normalizeMenuPath(path: string) {
  try { return decodeURI(path).toLowerCase().replace(/\/+$/, ''); }
  catch { return path; }
}
const FullLayout: FC<{ sidebar?: ReactElement; header?: ReactElement }> = ({ sidebar, header }) => {
  useDesktopFrame('dashboard');
  const desktop = isDesktopClient();
  const { mutate } = useSWRConfig();
  useEffect(() => {
    if (!hasScopedDesktopDevices()) return;
    void desktopRequest('syncDeviceAccount').then(() => void mutate('desktop-link-status')).catch(() => {});
    return () => { void desktopRequest('suspendDevice').catch(() => {}); };
  }, [mutate]);
  const { nickname, readable } = useLoaderData<{ nickname: string; readable: string[] }>();
  const { pathname } = useLocation();
  const path = normalizeMenuPath(pathname);
  const scrollViewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    scrollViewport.current?.scrollTo(0, 0);
  }, [pathname]);
  const { data } = useMenuSettings();
  const menu = useMemo(() => resolveManagementMenu(data?.settings ?? {}, (route) => readable.includes(route), tr), [data, readable]);
  const allowed = !menuPaths.has(path) || readable.includes(path)
    || (path === '/admin/devices' && readable.includes('/admin/install'))
    || (path === featurePages.detail.path && readable.includes(featurePages.comments.path));
  const fullWidthList = useMatches().some(({ handle }) =>
    (handle as { fullWidthList?: boolean } | undefined)?.fullWidthList === true
  );
  const workspace = useMatches().some(({ handle }) =>
    (handle as { workspace?: boolean } | undefined)?.workspace === true
  );
  const content = (
    <div className={cn("flex flex-1 flex-col gap-4", workspace ? "min-h-0 p-2" : "p-4")}>
      <div className={cn("w-full mx-auto", !fullWidthList && "container")}>
        <div className={desktop || workspace ? "min-h-0" : "min-h-[calc(100vh-140px)]"}>
          {allowed ? <Outlet /> : <section aria-label={tr("访问受限")} className="grid justify-items-start gap-2 border border-border p-4 text-sm">
            <p>{tr("当前角色没有查看此页面的权限。")}</p>
            <Link to="/" className="underline underline-offset-2">{tr("返回可用页面")}</Link>
          </section>}
        </div>
      </div>
    </div>
  );

  return (
    <SidebarProvider
      defaultOpen={true}
      className={desktop ? 'desktop-dashboard' : undefined}
      style={{ "--sidebar-width-icon": "52px" } as React.CSSProperties}
    >

        <Toaster position="top-right" />
        {sidebar ?? <Sidebar menu={menu} />}

      <SidebarInset className={cn("min-w-0 overflow-clip rounded-none! xl:overflow-hidden",
        !desktop && "xl:m-2 xl:outline xl:outline-border",
        !header && "framedock-dashboard-shell")}>
        {/* Top Header  */}
       {header ?? <Header search={<DashboardSearch menu={menu} />} profile={<ProfileMenu nickname={nickname} />} />}

        {desktop ? <SimpleBar className="app-scroll min-h-0 flex-1"
          scrollableNodeProps={{ ref: scrollViewport, 'aria-label': tr('工作台') }}>
          {content}
        </SimpleBar> : content}
      </SidebarInset>
    </SidebarProvider>
  );
};

export default FullLayout;
