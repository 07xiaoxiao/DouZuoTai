import type { PermissionAction } from './src/lib/role-permissions';
import { featurePages, isFeatureGroup } from './src/lib/douyin-features';

export function pagePermissionFor(localPath: string, method = ''): [string, PermissionAction] | undefined {
  const path = localPath.slice('/api/local-admin'.length);
  const requested = method === 'GET' ? 'read' : method === 'DELETE' ? 'delete' : 'modify';
  if (path === '/douyin/overview' && method === 'GET') return ['/admin/overview', 'read'];
  if (path === '/douyin/accounts' && method === 'GET') return ['/admin/douyin-accounts', 'read'];
  if (/^\/douyin\/devices\/[a-f0-9-]{36}\/remove-authorization$/.test(path) && method === 'POST') {
    return ['/admin/douyin-accounts', 'delete'];
  }
  if ((path === '/douyin/works' && method === 'POST') ||
      (method === 'GET' && (path === '/douyin/works/accounts' || /^\/douyin\/works\/[a-f0-9-]{36}$/.test(path)))) {
    return ['/admin/works', 'read'];
  }
  const feature = path.match(/^\/douyin\/features\/([a-z]+)(?:\/(accounts|[a-f0-9-]{36}))?$/);
  if (feature && isFeatureGroup(feature[1]) && (method === 'GET' ? Boolean(feature[2]) : method === 'POST' && !feature[2])) {
    return [featurePages[feature[1]].path, 'read'];
  }
  if (path === '/douyin/devices' && method === 'GET') return ['/admin/devices', 'read'];
  if (/^\/douyin\/devices\/[a-f0-9-]{36}$/.test(path) && method === 'DELETE') return ['/admin/devices', 'delete'];
  if (path === '/douyin/invitations' && (method === 'GET' || method === 'POST')) return ['/admin/install', requested];
  if (path === '/douyin/link-this-device' && method === 'POST') return ['/admin/install', 'modify'];
  if (/^\/douyin\/invitations\/[a-f0-9-]{36}$/.test(path) && method === 'DELETE') return ['/admin/install', 'delete'];
  if (path === '/douyin/settings' && (method === 'GET' || method === 'PATCH')) return ['/admin/settings', requested];
  if (path === '/douyin/activity/installation' && method === 'GET') return ['/admin/records/installations', 'read'];
  if (path === '/douyin/activity/status' && method === 'GET') return ['/admin/records/device-status', 'read'];
  if (path === '/douyin/activity/operations' && method === 'GET') return ['/admin/records/douyin-operations', 'read'];
  if (path === '/menu-settings') return method === 'GET' ? undefined : ['/admin/menus', 'modify'];
  if (path === '/usage-stats') return ['/admin/usage-stats', 'read'];
  if (path === '/muse-api-test') return ['/admin/api-test', 'read'];
  if (path === '/muse-login') return ['/admin/accounts', method === 'GET' ? 'read' : 'modify'];
  if (path === '/muse-accounts') return ['/admin/accounts', requested];
  if (/^\/client-keys(?:\/|$)/.test(path)) return ['/admin/keys', requested];
  if (/^\/(users|employees)(?:\/|$)/.test(path)) return ['/admin/users', requested];

  const admin = path.match(/^\/muse-admin\/(accounts|tasks|media|generation-queue|apikey|extension|update|activity)(?:\/|$)/)?.[1];
  if (admin === 'accounts') return ['/admin/accounts', requested];
  if (admin === 'tasks') return ['/admin/records/tasks', method === 'GET' ? 'read' : 'delete'];
  if (admin === 'media') return ['/admin/media', method === 'GET' ? 'read' : 'delete'];
  if (admin === 'apikey') return ['/admin/service-settings', 'modify'];
  if (admin === 'generation-queue' || admin === 'update') return ['/admin/service-settings', requested];
  if (admin === 'extension') return ['/admin/cookie-tools', 'read'];
  if (admin === 'activity') {
    return [path.endsWith('/operations') ? '/admin/records/operations' : '/admin/records/requests', 'read'];
  }
}
