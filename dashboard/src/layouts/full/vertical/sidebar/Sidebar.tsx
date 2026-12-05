import React from 'react';
import NavCollapse from './nav-collapse';
import FullLogo from '../../shared/logo/FullLogo';

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
} from 'src/components/ui/sidebar';
import type { MenuItem } from './sidebaritems';
import { managementMenu } from './management-menu';
import { isDesktopClient } from '@/lib/desktop-bridge';
import { DesktopReleaseFooter } from '@/components/admin/desktop-release-footer';

const SidebarLayout = ({ menu = managementMenu, ...props }: React.ComponentProps<typeof Sidebar> & { menu?: MenuItem[] }) => {
  return <DashboardSidebar menu={menu} footer={<DesktopReleaseFooter />} {...props} />;
};

export function DashboardSidebar({ menu, footer, menuExtra, ...props }: React.ComponentProps<typeof Sidebar> & {
  menu: MenuItem[]; footer?: React.ReactNode; menuExtra?: React.ReactNode;
}) {
  return (
     <Sidebar
            variant="inset"
            collapsible="icon"
            {...props}
            className="sidebar-box **:data-[slot=sidebar-inner]:bg-background **:data-[slot=sidebar-inner]:border **:data-[slot=sidebar-inner]:border-border group-data-[state=collapsed]:hover:shadow-xl"
            side="left"
        >
            <SidebarHeader data-desktop-drag={isDesktopClient() ? '' : undefined} className="p-3 group-data-[state=collapsed]:px-2.5 flex flex-row items-center justify-between border-b border-border">
                <FullLogo alwaysShowName />
            </SidebarHeader>

            <SidebarContent className="overflow-x-hidden overflow-y-auto overscroll-y-contain">
                    <SidebarGroup className="flex items-center justify-center group-data-[state=collapsed]:px-2 px-3 py-4">
                        <div className="px-0 group-data-[state=collapsed]:px-0 w-full flex flex-col gap-4">
                            <NavCollapse menu={menu} className="text-sm" />
                            {menuExtra}
                        </div>
                    </SidebarGroup>
            </SidebarContent>

            {footer && <SidebarFooter className="p-0">
                {footer}
            </SidebarFooter>}

        </Sidebar >

  );
};

export default SidebarLayout;
