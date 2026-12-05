import { useState } from 'react';
import { useRouteLoaderData } from 'react-router';
import useSWR, { useSWRConfig } from 'swr';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { AdminActionDialog } from '@/components/admin/admin-action-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { tr } from '@/context/language/locale';
import { announcementsPath, announcementTypes, fetchAnnouncements, type Announcement } from '@/lib/announcements';
import { adminRequest } from '@/lib/admin-request';
import { ManagementList, Timestamp, type ListColumn } from './shared';

export default function AnnouncementsPage() {
  const { modifiable, deletable } = useRouteLoaderData('admin-shell') as { modifiable: string[]; deletable: string[] };
  const [draft, setDraft] = useState<{ id: string; notice?: Announcement }>();
  const [confirm, setConfirm] = useState<{ notice: Announcement; action: 'publish' | 'unpublish' | 'delete' }>();
  const canModify = modifiable.includes('/admin/announcements');
  const canDelete = deletable.includes('/admin/announcements');
  const endpoint = announcementsPath + '/manage';
  const { data, error, isLoading, mutate } = useSWR(endpoint, fetchAnnouncements);
  const { mutate: refreshAnnouncements } = useSWRConfig();
  const refresh = () => { void mutate(); void refreshAnnouncements(announcementsPath); };
  async function changeAnnouncement(path: string, method: string, payload: object) {
    try { await adminRequest(path, method, payload); }
    finally { refresh(); }
  }
  const columns: ListColumn<Announcement>[] = [
    { label: tr('公告标题'), value: (notice) => <details>
      <summary className="cursor-pointer font-medium">{notice.title}</summary>
      <p className="mt-2 whitespace-pre-wrap break-words">{notice.body}</p>
    </details> },
    { label: tr('类型'), width: '130px', value: (notice) => tr(announcementTypes[notice.kind]) },
    { label: tr('状态'), width: '96px', value: (notice) => <Badge variant={notice.published ? 'secondary' : 'outline'}>
      {tr(notice.published ? '已上架' : '已下架')}
    </Badge> },
    { label: tr('发布时间'), width: '170px', value: (notice) => <Timestamp value={notice.publishedAt} /> },
  ];
  if (canModify || canDelete) columns.push({ label: tr('操作'), width: '180px', actions: true, value: (notice) => <>
    {canModify && <>
      <Button size="sm" variant="ghost" onClick={() => setDraft({ id: notice.id, notice })}>{tr('编辑')}</Button>
      <Button size="sm" variant="ghost" onClick={() => setConfirm({ notice, action: notice.published ? 'unpublish' : 'publish' })}>
        {tr(notice.published ? '下架' : '上架')}
      </Button>
    </>}
    {canDelete && <Button size="sm" variant="ghost" className="text-destructive"
      onClick={() => setConfirm({ notice, action: 'delete' })}>{tr('删除')}</Button>}
  </> });
  const confirmTexts = confirm?.action === 'delete' ? ['删除公告', '删除「{0}」？', '删除', '公告已删除']
    : confirm?.action === 'unpublish' ? ['下架公告', '下架「{0}」后，用户将看不到此公告。', '下架', '公告已下架']
    : ['上架公告', '重新上架「{0}」？', '上架', '公告已上架'];
  return <>
    <ManagementList label={tr('公告管理')} columns={columns} records={data?.records ?? []}
      rowKey={(notice) => notice.id} searchLabel={tr('搜索公告')} searchText={(notice) => notice.title}
      empty={tr('暂无公告')} loading={isLoading} error={error} refresh={() => void mutate()}
      actions={canModify && <Button size="sm" onClick={() => setDraft({ id: crypto.randomUUID() })}>
        <Plus />{tr('发布公告')}
      </Button>} />
    {draft && <AdminActionDialog title={tr(draft.notice ? '编辑公告' : '发布公告')} description={tr('普通公告显示在铃铛里，弹窗公告会在登录后的界面弹出。')}
      button={tr(draft.notice ? '保存' : '发布公告')} close={() => setDraft(undefined)} action={async (fields) => {
        await changeAnnouncement(draft.notice ? `${endpoint}/${draft.id}` : endpoint, draft.notice ? 'PATCH' : 'POST', {
          id: draft.id, revision: draft.notice?.revision, title: fields.get('title'), body: fields.get('body'), kind: fields.get('kind'),
        });
        toast.success(tr(draft.notice ? '公告已更新' : '公告已发布'));
      }}>
      <div className="grid gap-1.5"><Label htmlFor="announcement-title">{tr('公告标题')}</Label>
        <Input id="announcement-title" name="title" required maxLength={80} autoFocus defaultValue={draft.notice?.title} />
      </div>
      <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
        <legend className="mb-2 text-sm font-medium">{tr('类型')}</legend>
        {Object.entries(announcementTypes).map(([kind, label]) => <label className="flex items-center gap-2 text-sm" key={kind}>
          <input className="accent-primary" type="radio" name="kind" value={kind} defaultChecked={kind === (draft.notice?.kind ?? 'normal')} />
          {tr(label)}
        </label>)}
      </fieldset>
      <div className="grid gap-1.5"><Label htmlFor="announcement-body">{tr('正文')}</Label>
        <Textarea id="announcement-body" name="body" required maxLength={2000} rows={6} defaultValue={draft.notice?.body} />
      </div>
    </AdminActionDialog>}
    {confirm && <AdminActionDialog title={tr(confirmTexts[0])} description={tr(confirmTexts[1], [confirm.notice.title])}
      button={tr(confirmTexts[2])} destructive={confirm.action === 'delete'} close={() => setConfirm(undefined)} action={async () => {
        const remove = confirm.action === 'delete';
        await changeAnnouncement(`${endpoint}/${confirm.notice.id}`, remove ? 'DELETE' : 'PATCH', {
          revision: confirm.notice.revision, ...(!remove && { published: confirm.action === 'publish' }),
        });
        toast.success(tr(confirmTexts[3]));
      }} />}
  </>;
}
