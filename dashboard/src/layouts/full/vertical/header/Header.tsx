import { tr } from '@/context/language/locale';
import { useSidebar } from "src/components/ui/sidebar";
import { Button } from "src/components/ui/button";
import { Menu, PanelLeft } from 'lucide-react';
import { Separator } from "src/components/ui/separator";

import FullLogo from "../../shared/logo/FullLogo";
import Search from "./Search";

import LightDark from "./Light-Dark";
import type { ReactNode } from 'react';
import { LanguageSwitch } from '@/components/admin/language-switch';
import { DesktopWindowControls } from '@/components/admin/desktop-window';
import { AnnouncementBell } from '@/components/admin/announcement-bell';
import { isDesktopClient } from '@/lib/desktop-bridge';
import './header.css';

const Header = ({ search, notification, profile }: { search?: ReactNode; notification?: ReactNode; profile?: ReactNode } = {}) => {

  const { toggleSidebar } = useSidebar();

  return (
    <header className="framedock-dashboard-header sticky top-0 z-2 border-b border-border bg-background">
      <nav data-desktop-drag={isDesktopClient() ? '' : undefined} className="mx-auto flex items-center justify-between gap-x-2 p-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="cursor-pointer rounded-full p-2 transition hover:bg-primary/5 max-xl:h-7! max-xl:rounded-none"
            aria-label={tr("切换侧栏")}
            onClick={toggleSidebar}
          >
            <PanelLeft size={21} className="hidden xl:block" />
            <Menu size={21} className="xl:hidden" />
          </Button>
          <div className="shrink-0 xl:hidden"><FullLogo alwaysShowName /></div>
          <Separator orientation="vertical" className="mx-2 mr-4 h-4 w-px self-center bg-border max-xl:hidden" />
          <div data-desktop-no-drag className="hidden min-w-0 flex-1 md:block md:max-w-xs">{search ?? <Search />}</div>
        </div>
        <div className="flex shrink-0 items-center sm:gap-1 max-xl:[&_button]:h-7! max-xl:[&_button]:rounded-none max-md:[&_button_span]:hidden">
          <LanguageSwitch />
          <LightDark />
          <AnnouncementBell />
          {notification}
          {profile}
          <DesktopWindowControls />
        </div>
      </nav>
    </header>
  );
};

export default Header;
