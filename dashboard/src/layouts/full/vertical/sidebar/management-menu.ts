import { Activity, Bell, Bot, ChartNoAxesColumnIncreasing, ClipboardList, ContactRound, Download, FileText, History, Images, ListTree, MessageCircle, Monitor, Search, Settings, ShieldCheck, SlidersHorizontal, Upload, Users, Video } from 'lucide-react';
import { featureAvailability, featurePages, workPages, type FeatureGroup } from '../../../../lib/douyin-features';
import type { ChildItem, MenuItem } from './sidebaritems';

function featureMenu(group: FeatureGroup, icon: ChildItem['icon']): ChildItem {
  const { label, path } = featurePages[group];
  const badgeContent = featureAvailability(group);
  return { name: label, url: path, icon, badge: Boolean(badgeContent), badgeContent };
}

export const managementMenu: MenuItem[] = [{
  heading: '工作台',
  items: [
    { name: '统计概览', url: '/admin/overview', icon: ChartNoAxesColumnIncreasing },
    { name: '设备管理', url: '/admin/devices', icon: Monitor },
    { name: '安装接入', url: '/admin/install', icon: Download },
    { name: '媒体库', url: '/admin/media', icon: Images },
  ],
}, {
  items: [
    {
      name: '抖音管理', id: 'douyin-management', icon: Video,
      items: [
        { name: '抖音账号', url: '/admin/douyin-accounts', icon: ContactRound },
        { name: '作品管理', url: workPages[0].path, icon: Video },
        { name: featurePages.detail.label, url: featurePages.detail.path, icon: FileText },
        { name: featurePages.comments.label, url: featurePages.comments.path, icon: MessageCircle },
        featureMenu('publish', Upload),
        featureMenu('search', Search),
        featureMenu('history', History),
        featureMenu('profile', Users),
        featureMenu('avatar', Bot),
      ],
    },
    {
      name: '系统管理',
      id: 'system',
      icon: Settings,
      items: [
        { name: '用户管理', url: '/admin/users', icon: Users },
        { name: '角色管理', url: '/admin/roles', icon: ShieldCheck },
        { name: '菜单管理', url: '/admin/menus', icon: ListTree },
        { name: '公告管理', url: '/admin/announcements', icon: Bell },
        { name: '系统设置', url: '/admin/settings', icon: SlidersHorizontal },
      ],
    },
    {
      name: '记录管理',
      id: 'records',
      icon: ClipboardList,
      items: [
        { name: '安装与绑定记录', url: '/admin/records/installations', icon: Download },
        { name: '设备与授权记录', url: '/admin/records/device-status', icon: Activity },
        { name: '操作记录', url: '/admin/records/operations', icon: History },
        { name: '抖音操作记录', url: '/admin/records/douyin-operations', icon: MessageCircle },
      ],
    },
  ],
}];

export type MenuSetting = { name?: string; hidden?: boolean; order?: number };
export type MenuSettings = Record<string, MenuSetting>;
export type MenuSettingsSnapshot = { version: number; settings: MenuSettings };
export type MenuNode = {
  id: string;
  name: string;
  parentId: string | null;
  order: number;
  locked: boolean;
  children: MenuNode[];
};

const itemKey = (item: ChildItem) => item.url ?? String(item.id);
const lockedIds = new Set(['system', '/admin/menus']);
export const businessMenuId = 'douyin';

function toMenuNode(item: ChildItem, index: number, parentId: string | null): MenuNode {
  const id = itemKey(item);
  return {
    id, name: item.name, parentId, order: (index + 1) * 10, locked: lockedIds.has(id),
    children: (item.items ?? []).map((child, position) => toMenuNode(child, position, id)),
  };
}

export const menuTree = managementMenu.flatMap((section) => section.heading
  ? [toMenuNode({ id: businessMenuId, name: section.heading, items: section.items }, 0, null)]
  : (section.items ?? []).map((item, index) => toMenuNode(item, index, null)));

export const editableMenus = menuTree.flatMap((group) => [group, ...group.children]);

export function sortMenuNodes(nodes: MenuNode[], settings: MenuSettings): MenuNode[] {
  return [...nodes].sort((a, b) => (settings[a.id]?.order ?? a.order) - (settings[b.id]?.order ?? b.order));
}

export function resolveManagementMenu(
  settings: MenuSettings, canRead: (path: string) => boolean = () => true,
  localize: (name: string) => string = (name) => name,
): MenuItem[] {
  function arrange(items: ChildItem[]): ChildItem[] {
    return items.map((item, index) => {
      const id = itemKey(item);
      const entry = settings[id];
      const locked = lockedIds.has(id);
      return {
        hidden: !locked && entry?.hidden,
        order: entry?.order ?? (index + 1) * 10,
        item: { ...item, name: (!locked && entry?.name) || localize(item.name), items: item.items && arrange(item.items) },
      };
    }).filter(({ hidden, item }) => !hidden && (!item.url || canRead(item.url)) && (!item.items || item.items.length > 0))
      .sort((left, right) => left.order - right.order)
      .map(({ item }) => item);
  }
  function combineWorkPages(item: ChildItem): ChildItem {
    if (item.id !== 'douyin-management' || !item.items) return item;
    const matchesWorkPage = (child: ChildItem) => workPages.some(({ path }) => path === child.url);
    const workList = item.items.find((child) => child.url === workPages[0].path);
    const entry = workList ?? item.items.find(matchesWorkPage);
    if (!entry) return item;
    return { ...item, items: item.items.flatMap((child) => child === entry ? [{
      ...entry, name: workList?.name ?? localize('作品管理'), icon: Video,
      matchPaths: workPages.map(({ path }) => path),
    }] : matchesWorkPage(child) ? [] : [child]) };
  }
  function combineDevicePages(items: ChildItem[]) {
    const devices = items.find(({ url }) => url === '/admin/devices');
    const setup = items.find(({ url }) => url === '/admin/install');
    if (!setup) return items;
    if (devices) return items.filter((item) => item !== setup);
    return items.map((item) => item === setup ? {
      ...setup, name: localize('设备管理'), url: '/admin/devices', icon: Monitor,
    } : item);
  }
  return managementMenu.filter((section) => !section.heading || !settings[businessMenuId]?.hidden)
    .map((section) => ({
      ...section,
      heading: section.heading && (settings[businessMenuId]?.name || localize(section.heading)),
      items: combineDevicePages(arrange(section.items ?? [])).map(combineWorkPages),
    }))
    .filter((section) => section.items.length > 0);
}
