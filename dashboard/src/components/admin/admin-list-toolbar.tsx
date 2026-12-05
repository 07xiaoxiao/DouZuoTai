import { getUiLanguage, tr } from '@/context/language/locale';
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from '@/lib/utils';

const formatInteger = new Intl.NumberFormat(getUiLanguage());

type Props = {
  searchLabel?: string;
  query?: string;
  onQueryChange?: (value: string) => void;
  onSearch?: () => void;
  maxQueryLength?: number;
  children?: ReactNode;
  actions?: ReactNode;
  paginationLabel?: string;
  page?: number;
  size?: number;
  total?: number;
  offset?: number;
  visible?: number;
  onPageChange?: (page: number) => void;
  disabled?: boolean;
};

export function AdminListToolbar({
  searchLabel, query, onQueryChange, onSearch, maxQueryLength = 32, children, actions, paginationLabel,
  page = 1, size = 0, total = 0, offset = 0, visible = 0, onPageChange, disabled,
}: Props) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <form role="search" className="flex min-w-0 flex-wrap items-center gap-2" onSubmit={(event) => {
        event.preventDefault();
        onSearch?.();
      }}>
        {searchLabel && <label className="flex h-8 w-96 max-w-full items-center gap-2 rounded-[3px] border border-input bg-muted/40 px-3 focus-within:ring-1 focus-within:ring-ring">
          <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <input type="search" className="w-full bg-transparent text-sm outline-none"
            aria-label={searchLabel} placeholder={searchLabel} value={query} maxLength={maxQueryLength}
            onChange={(event) => onQueryChange?.(event.target.value)} />
        </label>}
        {children}
        <button type="submit" hidden>{tr("搜索")}</button>
      </form>
      {paginationLabel && <nav aria-label={paginationLabel} className="flex items-center gap-2">
        <span aria-live="polite" className="mr-1 text-sm tabular-nums text-muted-foreground">
          {visible ? `${offset + 1}–${offset + visible}` : "0"} / {formatInteger.format(total)}
        </span>
        <Button variant="outline" size="icon" aria-label={tr("上一页")} disabled={disabled || !onPageChange || page <= 1} onClick={() => onPageChange?.(page - 1)}><ChevronLeft /></Button>
        <Button variant="outline" size="icon" aria-label={tr("下一页")} disabled={disabled || !onPageChange || page * size >= total} onClick={() => onPageChange?.(page + 1)}><ChevronRight /></Button>
      </nav>}
      {actions}
    </div>
  );
}

export function AdminListFilter({
  label, allLabel, value, options, onChange, size, className,
}: {
  label: string;
  allLabel: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
  size?: 'sm' | 'default';
  className?: string;
}) {
  return (
    <Select value={value || "all"} onValueChange={(next) => onChange(next === "all" ? "" : next ?? "")}>
      <SelectTrigger aria-label={tr(label)} size={size} className={cn('rounded-[3px]', className)}><SelectValue>{tr(value ? options[value] ?? value : allLabel)}</SelectValue></SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        <SelectItem value="all">{tr(allLabel)}</SelectItem>
        {Object.entries(options).map(([key, name]) => <SelectItem key={key} value={key}>{tr(name)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export function AdminMobilePagination({ label, page, pageCount, onPageChange, disabled }: {
  label: string; page: number; pageCount: number; onPageChange: (page: number) => void; disabled?: boolean;
}) {
  if (pageCount <= 1) return null;
  return (
    <nav aria-label={label}
      className="fixed inset-x-0 bottom-0 z-5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-t border-border bg-background px-4 pt-2 pb-[calc(8px+env(safe-area-inset-bottom,0px))] text-sm">
      <Button type="button" size="sm" variant="outline" className="justify-self-start rounded-none"
        disabled={disabled || page === 1} onClick={() => onPageChange(page - 1)}>
        <ChevronLeft aria-hidden="true" />{tr("上一页")}
      </Button>
      <span aria-live="polite" className="tabular-nums">{formatInteger.format(page)} / {formatInteger.format(pageCount)}</span>
      <Button type="button" size="sm" variant="outline" className="justify-self-end rounded-none"
        disabled={disabled || page === pageCount} onClick={() => onPageChange(page + 1)}>
        {tr("下一页")}<ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  );
}
