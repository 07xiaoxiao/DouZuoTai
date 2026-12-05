import { tr } from '@/context/language/locale';
import { useState, type DragEvent, type FormEvent } from 'react';
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, Ellipsis, Eye, EyeOff, File, Folder, GripVertical, Pencil,
} from 'lucide-react';
import { toast } from 'sonner';
import { AdminActionDialog } from '@/components/admin/admin-action-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  editableMenus, menuTree, businessMenuId, sortMenuNodes,
  type MenuNode, type MenuSetting, type MenuSettings, type MenuSettingsSnapshot,
} from '@/layouts/full/vertical/sidebar/management-menu';
import { adminRequest } from '@/lib/admin-request';
import { menuSettingsEndpoint, useMenuSettings } from '@/lib/use-menu-settings';
import './menus.css';

const defaultExpanded = ['system', 'records'];
const roots = menuTree.filter(({ id }) => id !== businessMenuId);
const businessRoot = menuTree.find(({ id }) => id === businessMenuId);
const nodeById = new Map(editableMenus.map((node) => [node.id, node]));
const emptySettings: MenuSettings = {};
type DropTarget = { id: string; after: boolean };

function siblings(node: MenuNode, settings: MenuSettings) {
  if (node.id === businessMenuId) return [node];
  const peers = node.parentId ? nodeById.get(node.parentId)?.children ?? [] : roots;
  return sortMenuNodes(peers, settings);
}

export default function MenusPage() {
  const { data, error, isLoading, mutate } = useMenuSettings();
  const [draft, setDraft] = useState<MenuSettingsSnapshot>();
  const [saving, setSaving] = useState(false);
  const [restore, setRestore] = useState(false);
  const [expanded, setExpanded] = useState<string[]>(defaultExpanded);
  const [editingId, setEditingId] = useState<string>();
  const [draggedId, setDraggedId] = useState<string>();
  const [dropTarget, setDropTarget] = useState<DropTarget>();
  const current = draft ?? data;
  const settings = current?.settings ?? emptySettings;
  const stale = !!draft && !!data && draft.version !== data.version;
  const selected = editingId ? nodeById.get(editingId) : undefined;
  const nameOf = (node: MenuNode) => settings[node.id]?.name?.trim() || tr(node.name);
  const editable = Boolean(current) && !saving && !error && !stale;
  const groups = [...(businessRoot ? [businessRoot] : []), ...sortMenuNodes(roots, settings)];

  function updateSettings(update: (previous: MenuSettings) => MenuSettings) {
    if (!editable) return;
    setDraft((previous) => {
      const base = previous ?? data;
      return base && { version: base.version, settings: update(base.settings) };
    });
  }

  function edit(id: string, change: MenuSetting) {
    updateSettings((previous) => ({ ...previous, [id]: { ...previous[id], ...change } }));
  }

  function openEditor(node: MenuNode) {
    setEditingId(node.id);
    const parentId = node.parentId;
    if (parentId) setExpanded((previous) => previous.includes(parentId) ? previous : [...previous, parentId]);
  }

  function toggleBranch(id: string) {
    setExpanded((previous) => previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]);
  }

  function saveOrder(nodes: MenuNode[]) {
    updateSettings((previous) => ({
      ...previous,
      ...Object.fromEntries(nodes.map((node, index) => [node.id, { ...previous[node.id], order: (index + 1) * 10 }])),
    }));
  }

  function move(node: MenuNode, offset: number) {
    const peers = siblings(node, settings);
    const index = peers.findIndex((item) => item.id === node.id);
    const destination = index + offset;
    if (destination < 0 || destination >= peers.length) return;
    [peers[index], peers[destination]] = [peers[destination], peers[index]];
    saveOrder(peers);
  }

  function clearDrag() {
    setDraggedId(undefined);
    setDropTarget(undefined);
  }

  function dragOver(event: DragEvent<HTMLDivElement>, node: MenuNode) {
    const dragged = draggedId && nodeById.get(draggedId);
    if (!editable || !dragged || dragged.id === node.id || node.id === businessMenuId || dragged.parentId !== node.parentId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const bounds = event.currentTarget.getBoundingClientRect();
    const after = event.clientY >= bounds.top + bounds.height / 2;
    if (dropTarget?.id !== node.id || dropTarget.after !== after) setDropTarget({ id: node.id, after });
  }

  function drop(event: DragEvent<HTMLDivElement>, node: MenuNode) {
    event.preventDefault();
    const dragged = draggedId && nodeById.get(draggedId);
    clearDrag();
    if (!dragged || dropTarget?.id !== node.id || dragged.id === node.id || dragged.parentId !== node.parentId ||
        event.dataTransfer.getData('text/plain') !== dragged.id) return;
    const peers = siblings(node, settings).filter((item) => item.id !== dragged.id);
    const index = peers.findIndex((item) => item.id === node.id);
    if (index < 0) return;
    peers.splice(index + (dropTarget.after ? 1 : 0), 0, dragged);
    saveOrder(peers);
  }

  async function persist(snapshot: MenuSettingsSnapshot) {
    setSaving(true);
    try {
      const result = await adminRequest<MenuSettingsSnapshot>(menuSettingsEndpoint, 'PUT', snapshot);
      await mutate(result, { revalidate: false });
      setDraft(undefined);
    } catch (error) {
      await mutate().catch(() => undefined);
      throw error;
    } finally {
      setSaving(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !editable) return;
    const invalid = editableMenus.find((node) => draft.settings[node.id]?.name?.trim() === '');
    if (invalid) {
      openEditor(invalid);
      toast.error(tr("请输入菜单显示名称。"));
      return;
    }
    try {
      await persist(draft);
      toast.success(tr("菜单设置已保存"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tr("保存菜单设置失败。"));
    }
  }

  function renderRow(node: MenuNode) {
    const folder = node.children.length > 0;
    const isOpen = expanded.includes(node.id);
    const hidden = Boolean(settings[node.id]?.hidden);
    const parentHidden = Boolean(node.parentId && settings[node.parentId]?.hidden);
    const name = nameOf(node);
    const toggleLabel = hidden ? tr("显示菜单") : tr("隐藏菜单");
    const canDrag = editable && siblings(node, settings).length > 1;
    const Icon = folder ? Folder : File;
    const EyeIcon = hidden || parentHidden ? EyeOff : Eye;
    return (
      <div className="menu-tree-row" data-selected={editingId === node.id} data-dragging={draggedId === node.id}
        data-drop={dropTarget?.id === node.id ? (dropTarget.after ? 'after' : 'before') : undefined}
        onDragOver={(event) => dragOver(event, node)} onDrop={(event) => drop(event, node)}>
        <div className="menu-tree-name">
          {folder && <Button type="button" variant="ghost" size="icon-sm" className="rounded-none"
            aria-label={(isOpen ? tr("折叠") : tr("展开")) + name} aria-expanded={isOpen}
            onClick={() => toggleBranch(node.id)}>
            {isOpen ? <ChevronDown /> : <ChevronRight />}
          </Button>}
          {(!folder || node.id !== businessMenuId) && <span className="menu-tree-grip" data-draggable={canDrag}
            draggable={canDrag} title={canDrag ? tr("拖动调整同级顺序") : undefined} aria-hidden="true"
            onDragStart={(event) => {
              event.dataTransfer.setData('text/plain', node.id);
              event.dataTransfer.effectAllowed = 'move';
              setDraggedId(node.id);
            }} onDragEnd={clearDrag}><GripVertical size={15} /></span>}
          <button type="button" className="menu-tree-select" aria-haspopup="dialog" onClick={() => openEditor(node)}>
            <Icon size={17} aria-hidden="true" />
            <span className="truncate" title={name}>{name}</span>
          </button>
        </div>
        <span className="menu-tree-visibility" data-hidden={hidden || parentHidden}>
          <EyeIcon size={16} aria-hidden="true" />
          {hidden ? tr("隐藏") : parentHidden ? tr("随分组隐藏") : tr("显示")}
        </span>
        <div className="menu-tree-actions">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm"
              className="rounded-none" aria-label={name + tr("的操作")} />}><Ellipsis /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-32 rounded-none">
              <DropdownMenuItem className="rounded-none" onClick={() => openEditor(node)}><Pencil />{tr("编辑菜单")}</DropdownMenuItem>
              <DropdownMenuItem className="rounded-none" disabled={!editable || node.locked}
                onClick={() => edit(node.id, { hidden: !hidden })}><EyeIcon />{toggleLabel}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    );
  }

  const peers = selected ? siblings(selected, settings) : [];
  const selectedIndex = peers.findIndex((node) => node.id === editingId);
  return (
    <section className="menu-manager" aria-label={tr("菜单管理")}>
      <form className="grid gap-4" onSubmit={(event) => void save(event)}>
        <div className="menu-manager-toolbar">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" className="rounded-none" disabled={!current}
              onClick={() => setExpanded(groups.map(({ id }) => id))}>{tr("全部展开")}</Button>
            <Button type="button" variant="outline" size="sm" className="rounded-none" disabled={!current}
              onClick={() => setExpanded([])}>{tr("全部折叠")}</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {draft && <Button type="button" size="sm" variant="outline" className="rounded-none"
              disabled={saving} onClick={() => setDraft(undefined)}>{tr("放弃修改")}</Button>}
            <Button type="button" size="sm" variant="outline" className="rounded-none"
              disabled={!data || Boolean(error) || saving} onClick={() => setRestore(true)}>{tr("恢复默认")}</Button>
            <Button type="submit" size="sm" className="rounded-none"
              disabled={!draft || !editable}>{saving ? tr("保存中…") : tr("保存设置")}</Button>
          </div>
        </div>
        {stale && <p role="alert" className="text-sm text-destructive">{tr("其他页面已更新菜单。请放弃本页修改，再重新编辑。")}</p>}
        {error ? <p role="alert" className="text-sm">{error.message} <Button type="button" variant="outline" size="sm"
          onClick={() => void mutate()}>{tr("重试")}</Button></p> : isLoading ? <p role="status" className="text-sm text-muted-foreground">{tr("正在加载菜单…")}</p> :
          <section className="menu-tree" aria-labelledby="menu-tree-heading">
            <div className="menu-tree-heading">
              <h2 id="menu-tree-heading">{tr("菜单结构")}</h2>
              <span>{tr("显示状态")}</span><span>{tr("操作")}</span>
            </div>
            <ul aria-label={tr("菜单结构")} onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(undefined);
            }}>
              {groups.map((group) => <li key={group.id}>
                {renderRow(group)}
                {expanded.includes(group.id) && <ul className="menu-tree-children" aria-label={nameOf(group)}>
                  {sortMenuNodes(group.children, settings).map((child) => <li key={child.id}>{renderRow(child)}</li>)}
                </ul>}
              </li>)}
            </ul>
          </section>}
      </form>
      {selected && <Dialog open onOpenChange={(open) => { if (!open) setEditingId(undefined); }}>
        <DialogContent className="rounded-none sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{tr("编辑菜单")}</DialogTitle>
            <DialogDescription>{tr("修改暂存于当前页面，点击「保存设置」后生效。")}</DialogDescription>
          </DialogHeader>
          <div className="menu-editor-fields">
            <Label htmlFor="menu-display-name">{tr("显示名称")}</Label>
            <Input id="menu-display-name" value={settings[selected.id]?.name ?? selected.name}
              maxLength={40} disabled={!editable || selected.locked}
              onChange={(event) => edit(selected.id, { name: event.target.value })} />
            <Label htmlFor="menu-route">{tr("菜单路径")}</Label>
            <Input id="menu-route" readOnly value={selected.parentId ? selected.id : tr("菜单分组")} />
            <Label htmlFor="menu-visibility">{tr("侧栏显示")}</Label>
            <label className="flex h-8 w-fit items-center gap-2">
              <input id="menu-visibility" type="checkbox" checked={selected.locked || !settings[selected.id]?.hidden}
                disabled={!editable || selected.locked}
                onChange={(event) => edit(selected.id, { hidden: !event.target.checked })} />{tr("显示")} </label>
          </div>
          {selected.locked && <p className="text-sm text-muted-foreground">{tr("此菜单固定显示，便于进入菜单管理。")}</p>}
          <DialogFooter className="rounded-none sm:justify-between">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" className="rounded-none"
                disabled={!editable || selectedIndex <= 0} onClick={() => move(selected, -1)}><ArrowUp />{tr("上移")}</Button>
              <Button type="button" variant="outline" size="sm" className="rounded-none"
                disabled={!editable || selectedIndex >= peers.length - 1} onClick={() => move(selected, 1)}><ArrowDown />{tr("下移")}</Button>
            </div>
            <DialogClose render={<Button type="button" size="sm" className="rounded-none" />}>{tr("完成")}</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
      {restore && data && <AdminActionDialog title={tr("恢复默认菜单")} description={tr("菜单名称、顺序和显示状态将还原为系统默认。")}
        button={tr("确认恢复")} close={() => setRestore(false)} action={async () => {
          await persist({ version: data.version, settings: {} });
          toast.success(tr("已恢复默认菜单"));
        }} />}
    </section>
  );
}
