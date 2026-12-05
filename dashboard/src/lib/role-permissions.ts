import { menuTree } from '../layouts/full/vertical/sidebar/management-menu';
import { featurePages } from './douyin-features';

export type RoleCode = 'admin' | 'user';
export type PermissionAction = 'read' | 'modify' | 'delete';
export type RolePermissions = Record<string, Partial<Record<PermissionAction, boolean>>>;
export type Role = { code: RoleCode; name: string; description: string; enabled: boolean; permissions: RolePermissions };

export const roleSettingsEndpoint = '/api/local-admin/roles';
export const roleManagementPath = '/admin/roles';
export const permissionColumns = [
  { key: 'read', label: '可读' }, { key: 'modify', label: '可修改' }, { key: 'delete', label: '可删除' },
] as const;

const modifiable = new Set([
  '/admin/install', '/admin/douyin-accounts', '/admin/users', roleManagementPath, '/admin/menus', '/admin/settings', '/admin/announcements',
  featurePages.comments.path, featurePages.avatar.path, featurePages.publish.path,
]);
const deletable = new Set(['/admin/devices', '/admin/install', '/admin/media', '/admin/announcements', '/admin/douyin-accounts']);
const newAdminMenus = new Set(['/admin/overview', '/admin/devices', '/admin/douyin-accounts', '/admin/works', '/admin/install',
  '/admin/settings', '/admin/announcements', '/admin/records/installations', '/admin/records/device-status', '/admin/records/douyin-operations',
  ...Object.values(featurePages).map(({ path }) => path)]);
const defaultUserMenus = new Set([
  '/admin/overview', '/admin/devices', '/admin/install', '/admin/media', '/admin/douyin-accounts', '/admin/works',
  featurePages.detail.path, featurePages.comments.path, featurePages.history.path, featurePages.profile.path,
  featurePages.avatar.path, featurePages.search.path, featurePages.publish.path,
]);
export const canConfigureRoleMenu = (code: RoleCode, path: string) => code === 'admin' || defaultUserMenus.has(path);
export const permissionMenus = menuTree.map((group) => ({
  ...group,
  children: group.children.map((menu) => {
    const actions: PermissionAction[] = ['read'];
    if (modifiable.has(menu.id)) actions.push('modify');
    if (deletable.has(menu.id)) actions.push('delete');
    return { ...menu, actions };
  }),
}));
const actionsByMenu = new Map(permissionMenus.flatMap(({ children }) => children.map(({ id, actions }) => [id, actions])));
export const isRecoveryRoleMenu = (code: RoleCode, path: string) => code === 'admin' && path === roleManagementPath;

export function rolePermissions(code: RoleCode, stored: RolePermissions | null): RolePermissions {
  return Object.fromEntries([...actionsByMenu].filter(([path]) => canConfigureRoleMenu(code, path)).map(([path, actions]) => {
    const fallback = code === 'admin' && (stored === null || newAdminMenus.has(path)) ||
      code === 'user' && stored === null && defaultUserMenus.has(path) ||
      path === '/admin/works' && stored?.['/admin/douyin-accounts']?.read === true;
    const read = isRecoveryRoleMenu(code, path) || (stored?.[path]?.read ?? fallback);
    const row = Object.fromEntries(actions.map((action) => [action,
      read && (action === 'read' || isRecoveryRoleMenu(code, path) || (stored?.[path]?.[action]
        ?? (code === 'admin' ? fallback : stored === null && (path === '/admin/douyin-accounts' || path === '/admin/install' && action === 'modify')))),
    ]));
    return [path, row];
  }));
}

export function validRolePermissions(input: unknown, code: RoleCode): input is RolePermissions {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  return Object.entries(input).every(([path, values]) => {
    const actions = actionsByMenu.get(path);
    return canConfigureRoleMenu(code, path) && !!actions && !!values && typeof values === 'object' && !Array.isArray(values) &&
      Object.entries(values).every(([action, enabled]) =>
        actions.some((candidate) => candidate === action) && typeof enabled === 'boolean');
  });
}

export function canAccessRoleMenu(role: Role | undefined, path: string, action: PermissionAction = 'read') {
  return !!role && canConfigureRoleMenu(role.code, path) && (isRecoveryRoleMenu(role.code, path) ||
    (role.enabled && role.permissions[path]?.read === true && role.permissions[path]?.[action] === true));
}
