import { tr } from '@/context/language/locale';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { framedockExtensionZip } from '@/lib/framedock-extension';
import { hostedFrameDock } from '@/lib/muse-admin';

export default function CookieToolsPage() {
  return (
    <section aria-label={tr("Cookie 工具")} className="grid gap-3 border border-border bg-background p-4">
      <h2 className="font-semibold">{tr("FrameDock Muse 登录助手")}</h2>
      {hostedFrameDock && <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>{tr("下载并解压 FrameDock 扩展。")}</li>
        <li>{tr("在 Chrome 或 Edge 扩展管理页开启「开发者模式」，加载解压后的文件夹。")}</li>
        <li>{tr("刷新 FrameDock，在「账号管理 → 新增账号 → 网页登录」点击「打开 Muse 登录窗口」。登录成功后账号会自动导入。")}</li>
      </ol>}
      {!hostedFrameDock && <p className="text-sm text-muted-foreground">{tr("在「账号管理 → 新增账号 → 网页登录」打开独立窗口。")}</p>}
      <div className="flex flex-wrap gap-2">
        <Button nativeButton={false} className="rounded-none" render={<Link to="/admin/accounts" />}>{tr("账号管理")}</Button>
        {hostedFrameDock && <Button nativeButton={false} variant="outline" className="rounded-none"
          render={<a href={framedockExtensionZip} download />}>{tr("下载 FrameDock 扩展")}</Button>}
      </div>
    </section>
  );
}
