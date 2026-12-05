import { tr } from '@/context/language/locale';
import { useRef, useState } from 'react';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export default function ProfileMenu({ nickname }: { nickname: string }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);

  async function signOut() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/local-admin/logout', { method: 'POST' });
      if (!response.ok) throw new Error(tr("退出登录失败"));
      window.location.replace('/admin/login/');
    } catch {
      pending.current = false;
      setBusy(false);
      toast.error(tr("退出登录失败，请重试。"));
    }
  }

  return (
    <div className="flex items-center gap-1.5">
      <span aria-hidden="true" className="h-4 w-px bg-border" />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" className="h-8 gap-1.5 rounded-none px-2"
          aria-label={nickname + tr("，用户菜单")} title={nickname} aria-busy={busy} />}>
          <UserRound aria-hidden="true" className="size-4 shrink-0" />
          <span className="max-w-[min(20vw,8rem)] truncate">{nickname}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className="w-[152px] rounded-none border border-border bg-background ring-0">
          <DropdownMenuItem className="h-8 cursor-pointer gap-2 rounded-none px-2" disabled={busy}
            onClick={() => void signOut()}>
            <LogOut aria-hidden="true" />
            {busy ? tr("正在退出…") : tr("退出登录")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
