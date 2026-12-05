import { useState, type FormEvent } from 'react';
import { Link, useLocation, useRouteLoaderData, useSearchParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { tr } from '@/context/language/locale';
import { douyinOperations, featurePages, normalizeFeatureFields, workPages } from '@/lib/douyin-features';
import type { DouyinWork } from '@/lib/douyin-admin';
import FeaturesPage from './Features';

export default function WorkDetails() {
  const { readable } = useRouteLoaderData('admin-shell') as { readable: string[] };
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const [error, setError] = useState('');
  const videoId = normalizeFeatureFields(douyinOperations.workDetail, { videoId: params.get('videoId') ?? '' })?.videoId;
  const work = (state as { work?: DouyinWork } | null)?.work;
  const device = params.get('device');
  const account = params.get('account');
  const back = { pathname: workPages[0].path,
    search: device ? new URLSearchParams({ device, ...(account && { account }) }).toString() : '' };

  function selectWork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget).get('videoId');
    const selected = normalizeFeatureFields(douyinOperations.workDetail, { videoId: input });
    if (!selected) {
      setError(tr('请填写有效的查询参数。作品链接需要包含数字作品 ID。'));
      return;
    }
    const next = new URLSearchParams(params);
    next.set('videoId', selected.videoId);
    setError('');
    setParams(next, { replace: true });
  }

  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-center gap-3">
      {readable.includes(workPages[0].path) && <Button variant="outline" size="sm" nativeButton={false}
        render={<Link to={back} />}><ArrowLeft />{tr('返回作品列表')}</Button>}
      <div className="min-w-0">
        <h1 className="break-words text-base font-semibold">{work?.id === videoId && work?.title ? work.title : tr('作品详情')}</h1>
        {videoId && <p className="text-xs text-muted-foreground">{tr('作品 ID')} {videoId}</p>}
      </div>
    </header>
    {videoId ? <>
      {readable.includes(featurePages.detail.path) && <FeaturesPage group="detail" fixedVideoId={videoId} />}
      {readable.includes(featurePages.comments.path) && <section aria-labelledby="work-comments-heading" className="grid min-w-0 gap-3 border-t border-border pt-4">
        <h2 id="work-comments-heading" className="text-sm font-semibold">{tr('作品评论')}</h2>
        <FeaturesPage group="comments" operationParam="commentOp" fixedVideoId={videoId} />
      </section>}
    </> : <form onSubmit={selectWork} className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Input name="videoId" className="w-full max-w-xs" aria-label={tr('作品 ID 或抖音链接')}
          placeholder={tr('作品 ID 或抖音链接')} defaultValue={params.get('videoId') ?? ''} required />
        <Button type="submit" size="sm">{tr('查看详情')}</Button>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
    </form>}
  </div>;
}
