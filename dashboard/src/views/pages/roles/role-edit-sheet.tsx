import { tr } from '@/context/language/locale';
import { useState, type FormEvent } from 'react';
import SimpleBar from 'simplebar-react';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import { AdminEditSheet } from '@/components/admin/admin-edit-sheet';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetFooter } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { canConfigureRoleMenu, isRecoveryRoleMenu, permissionColumns, permissionMenus, type PermissionAction, type Role, type RolePermissions } from '@/lib/role-permissions';
import { useMenuSettings } from '@/lib/use-menu-settings';
import { featureAvailabilityForPath } from '@/lib/douyin-features';

export function RoleEditSheet({ role, trigger, mobile, close, onSave }: {
  role: Role;
  trigger: HTMLElement;
  mobile: boolean;
  close: () => void;
  onSave: (changes: Pick<Role, 'name' | 'description' | 'permissions'>) => Promise<void>;
}) {
  const { data: menus } = useMenuSettings();
  const availableMenus = permissionMenus.map((group) => ({
    ...group, children: group.children.filter(({ id }) => canConfigureRoleMenu(role.code, id)),
  })).filter(({ children }) => children.length > 0);
  const [permissions, setPermissions] = useState<RolePermissions>(role.permissions);
  const [collapsed, setCollapsed] = useState<string[]>(() => mobile ? availableMenus.slice(1).map(({ id }) => id) : []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function setPermission(id: string, action: PermissionAction, checked: boolean) {
    setPermissions((previous) => ({
      ...previous,
      [id]: action === 'read' && !checked ? { read: false } : { ...previous[id], [action]: checked },
    }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get('name') ?? '').trim();
    if (!name) { setError(tr("请输入角色名称。")); return; }
    setSaving(true);
    setError('');
    try {
      await onSave({ name, description: String(fields.get('description') ?? '').trim(), permissions });
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tr("保存失败。"));
      setSaving(false);
    }
  }

  return (
    <Sheet open onOpenChange={(open) => { if (!open && !saving) close(); }}>
      <AdminEditSheet title={tr("编辑角色")} description={tr('{0}的资料与菜单权限', [tr(role.name)])} saving={saving}
        wide className="role-edit-sheet" finalFocus={() => trigger}>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void save(event)}>
          <SimpleBar className="app-scroll min-h-0 flex-1">
            <div className="role-edit-body grid min-w-0 content-start gap-5 p-5">
              <div className="grid gap-2">
                <Label htmlFor="role-name">{tr("角色名称")}</Label>
                <Input id="role-name" name="name" className="rounded-none" defaultValue={role.name} maxLength={40} disabled={saving} required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="role-description">{tr("说明")}</Label>
                <Textarea id="role-description" name="description" className="rounded-none" defaultValue={role.description} maxLength={200} rows={2} disabled={saving} />
              </div>
              <fieldset className="min-w-0" disabled={saving}>
                <legend className="mb-2 text-sm font-semibold">{tr("菜单权限")}</legend>
                <p className="mb-3 text-xs text-muted-foreground">{tr("先勾选可读，再配置该菜单支持的修改和删除权限。")}</p>
                <div className="role-permission-matrix border border-border">
                  <table aria-label={tr("菜单权限")} className="w-full table-fixed border-collapse text-sm">
                    <thead className="border-b border-border bg-muted">
                      <tr>
                        <th scope="col" className="p-2 text-left font-medium">{tr("菜单")}</th>
                        {permissionColumns.map(({ key, label }) => <th key={key} scope="col" className="w-16 px-1 py-2 text-center font-medium">{tr(label)}</th>)}
                      </tr>
                    </thead>
                    {availableMenus.map((group) => {
                      const open = !collapsed.includes(group.id);
                      const GroupIcon = open ? ChevronDown : ChevronRight;
                      const sectionName = menus?.settings[group.id]?.name ?? tr(group.name);
                      return <tbody key={group.id}>
                        <tr className="border-b border-border bg-muted/40">
                          <th scope="rowgroup" colSpan={4} className="p-0 text-left">
                            <button type="button" className="flex w-full items-center gap-2 px-2 py-2 font-medium"
                              aria-expanded={open} onClick={() => setCollapsed((before) =>
                                open ? [...before, group.id] : before.filter((id) => id !== group.id))}>
                              <GroupIcon size={14} aria-hidden="true" /><Folder size={15} aria-hidden="true" />{sectionName}
                            </button>
                          </th>
                        </tr>
                        {open && group.children.map((menu) => {
                          const name = menus?.settings[menu.id]?.name ?? tr(menu.name);
                          const locked = isRecoveryRoleMenu(role.code, menu.id);
                          const availability = featureAvailabilityForPath(menu.id);
                          return <tr key={menu.id} className="border-b border-border last:border-0">
                            <th scope="row" className="py-2 pl-8 pr-2 text-left font-normal">
                              {name}{locked && <small className="ml-2 text-muted-foreground">{tr("恢复入口")}</small>}
                              {availability && <small className="ml-2 text-muted-foreground">{tr(availability)}</small>}
                            </th>
                            {permissionColumns.map(({ key, label }) => <td key={key} className="px-1 text-center">
                              {menu.actions.includes(key) ? <Checkbox className={mobile ? 'mx-auto rounded-none' : 'mx-auto'} aria-label={name + ' ' + tr(label)}
                                checked={permissions[menu.id]?.[key] === true}
                                disabled={saving || locked || (key !== 'read' && permissions[menu.id]?.read !== true)}
                                onCheckedChange={(checked) => setPermission(menu.id, key, checked)} />
                                : <span className="text-muted-foreground" aria-label={tr("此菜单无此操作")}>—</span>}
                            </td>)}
                          </tr>;
                        })}
                      </tbody>;
                    })}
                  </table>
                </div>
              </fieldset>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </div>
          </SimpleBar>
          <SheetFooter className="flex flex-row justify-end gap-2 border-t px-5 py-3">
            <Button type="button" variant="outline" size={mobile ? 'sm' : 'default'} className="rounded-none"
              disabled={saving} onClick={close}>{tr("取消")}</Button>
            <Button type="submit" size={mobile ? 'sm' : 'default'} className="rounded-none"
              disabled={saving}>{saving ? tr("保存中…") : tr("保存")}</Button>
          </SheetFooter>
        </form>
      </AdminEditSheet>
    </Sheet>
  );
}
