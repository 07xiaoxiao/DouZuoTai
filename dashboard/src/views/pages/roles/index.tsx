import { tr } from '@/context/language/locale';
import { useState } from 'react';
import { toast } from 'sonner';
import { useRevalidator } from 'react-router';
import useSWR from 'swr';
import { AdminList, AdminListActions } from '@/components/admin/admin-list';
import { AdminActionDialog } from '@/components/admin/admin-action-dialog';
import { Button } from '@/components/ui/button';
import { TableCell } from '@/components/ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { adminRequest } from '@/lib/admin-request';
import { canAccessRoleMenu, roleSettingsEndpoint as endpoint, type Role } from '@/lib/role-permissions';
import { useMenuSettings } from '@/lib/use-menu-settings';
import { resolveManagementMenu } from '@/layouts/full/vertical/sidebar/management-menu';
import { RoleEditSheet } from './role-edit-sheet';
import './roles.css';

const getRoles = (url: string) => adminRequest<{ roles: Role[] }>(url);

const columns = [
  { label: tr("角色名称"), width: '116px', className: 'pl-4!' },
  { label: tr("角色标识"), width: '94px' },
  { label: tr("说明"), width: '20%' },
  { label: tr("可见菜单") },
  { label: tr("状态"), width: '88px' },
  { label: tr("操作"), width: '128px', actions: true },
];

export default function RolesPage() {
  const mobile = useIsMobile();
  const { data, error, isLoading, mutate } = useSWR(endpoint, getRoles);
  const { data: menuSettings } = useMenuSettings();
  const { revalidate } = useRevalidator();
  const [editing, setEditing] = useState<{ role: Role; trigger: HTMLElement }>();
  const [toggling, setToggling] = useState<Role>();
  const nextStatus = toggling?.enabled ? tr("禁用") : tr("启用");
  const roles = data?.roles ?? [];
  const emptyMessage = tr("暂无角色");
  const visibleMenus = (role: Role) => resolveManagementMenu(menuSettings?.settings ?? {},
    (path) => canAccessRoleMenu(role, path), tr)
    .flatMap(({ items }) => (items ?? []).flatMap((item) => (item.items ?? [item]).map(({ name }) => name))).join('、') || '—';

  async function update(role: Role, changes: Partial<Pick<Role, 'name' | 'description' | 'enabled' | 'permissions'>>) {
    const { role: saved } = await adminRequest<{ role: Role }>(endpoint + '/' + role.code, 'PATCH', changes);
    await mutate((previous) => ({
      roles: (previous?.roles ?? []).map((record) => record.code === saved.code ? saved : record),
    }), { revalidate: true, throwOnError: false });
    if (role.code === 'admin') await revalidate();
  }

  const roleStatus = (role: Role) => (
    <span className="inline-flex shrink-0 items-center gap-2">
      <span aria-hidden="true" className={role.enabled ? 'size-1.5 rounded-full bg-green-600' : 'size-1.5 rounded-full bg-muted-foreground'} />
      {role.enabled ? tr("已启用") : tr("已禁用")}
    </span>
  );
  const roleActions = (role: Role) => (
    <>
      <Button type="button" variant={mobile ? 'outline' : 'ghost'} size="sm" className="rounded-none"
        aria-label={tr('编辑{0}', [tr(role.name)])} onClick={(event) => setEditing({ role, trigger: event.currentTarget })}>{tr("编辑")}</Button>
      <Button type="button" variant={mobile ? 'outline' : 'ghost'} size="sm" className="rounded-none"
        aria-label={tr(role.enabled ? '禁用{0}' : '启用{0}', [tr(role.name)])}
        onClick={() => setToggling(role)}>{role.enabled ? tr("禁用") : tr("启用")}</Button>
    </>
  );

  return (
    <section className="roles-page min-w-0" aria-label={tr("角色管理")}>
      {mobile ? (
        error ? <div className="roles-mobile-message" role="alert">{error.message}{' '}
          <Button size="sm" variant="outline" onClick={() => void mutate()}>{tr("重试")}</Button></div>
          : isLoading ? <p className="roles-mobile-message" role="status">{tr("加载中…")}</p>
          : roles.length ? <ul className="roles-mobile-list" aria-label={tr("角色列表")}>
            {roles.map((role) => (
              <li key={role.code}>
                <div className="roles-mobile-heading">
                  <strong>{tr(role.name)}</strong>
                  <code>{role.code}</code>
                </div>
                <p>{tr(role.description) || '—'}</p>
                <p>{tr('可见菜单')} {visibleMenus(role)}</p>
                <div className="roles-mobile-controls">
                  {roleStatus(role)}
                  <div className="roles-mobile-actions">{roleActions(role)}</div>
                </div>
              </li>
            ))}
          </ul> : <p className="roles-mobile-message">{emptyMessage}</p>
      ) : <AdminList label={tr("角色列表")} columns={columns} rows={roles}
        className="roles-table" loading={isLoading} errorMessage={error?.message} onRetry={() => void mutate()}
        rowKey={(record) => record.code} emptyMessage={emptyMessage}
        renderCells={(role) => (
          <>
            <TableCell className="role-text-cell pl-4! font-medium">{tr(role.name)}</TableCell>
            <TableCell className="role-text-cell font-mono text-muted-foreground">{role.code}</TableCell>
            <TableCell className="role-text-cell text-muted-foreground">{tr(role.description) || '—'}</TableCell>
            <TableCell className="role-text-cell">{visibleMenus(role)}</TableCell>
            <TableCell>{roleStatus(role)}</TableCell>
            <AdminListActions>{roleActions(role)}</AdminListActions>
          </>
        )}
      />}
      {editing && <RoleEditSheet role={editing.role} trigger={editing.trigger} mobile={mobile} close={() => setEditing(undefined)}
        onSave={async (changes) => { await update(editing.role, changes); toast.success(tr("角色已更新")); }} />}
      {toggling && <AdminActionDialog title={tr(toggling.enabled ? '禁用角色' : '启用角色')}
        description={tr(toggling.enabled ? '确认禁用「{0}」角色？' : '确认启用「{0}」角色？', [tr(toggling.name)])}
        button={nextStatus} destructive={toggling.enabled}
        close={() => setToggling(undefined)} action={async () => {
          await update(toggling, { enabled: !toggling.enabled });
          toast.success(tr(toggling.enabled ? '角色已禁用' : '角色已启用'));
        }} />}
    </section>
  );
}
