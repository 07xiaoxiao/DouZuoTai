import { tr } from '@/context/language/locale';
import { useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export function AdminActionDialogFooter({ className, ...props }: ComponentProps<typeof DialogFooter>) {
  return <DialogFooter {...props} className={cn(
    'max-sm:flex-row max-sm:justify-end max-sm:rounded-none! max-sm:py-3 max-sm:[&>button]:h-7! max-sm:[&>button]:min-w-18 max-sm:[&>button]:rounded-none! max-sm:[&>button]:text-xs',
    className,
  )} />;
}

export function AdminActionDialog({ title, description, children, action, close, destructive = false, button = tr("确认") }: {
  title: string;
  description: string;
  children?: ReactNode;
  action: (fields: FormData, submitter: string) => Promise<string | void>;
  close: () => void;
  destructive?: boolean;
  button?: string;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const fields = new FormData(event.currentTarget);
    setPending(true);
    setFailed(false);
    setMessage('');
    try {
      const result = await action(fields, submitter?.value ?? '');
      if (result) setMessage(result);
      else close();
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : tr("操作失败。"));
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) close(); }}>
      <DialogContent className="max-h-[90vh] overflow-auto rounded-none max-sm:rounded-none! sm:max-w-xl" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} autoComplete="off">
          {children && <fieldset disabled={pending} className="grid gap-3 [&_input]:rounded-none [&_textarea]:rounded-none">
            {children}
          </fieldset>}
          {message && <p role={failed ? 'alert' : 'status'} className={`mt-3 whitespace-pre-wrap break-words ${failed ? 'text-destructive' : 'text-muted-foreground'}`}>{message}</p>}
          <AdminActionDialogFooter className={cn('rounded-none', children || message ? 'mt-4' : 'sm:mt-4')}>
            <Button type="button" variant="outline" className="rounded-none" disabled={pending} onClick={close}>{tr("关闭")}</Button>
            <Button type="submit" variant={destructive ? 'destructive' : 'default'} className="rounded-none" disabled={pending}>
              {pending ? tr("处理中…") : button}
            </Button>
          </AdminActionDialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
