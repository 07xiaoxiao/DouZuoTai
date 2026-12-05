import { tr } from '@/context/language/locale';
import type { ComponentProps, Key, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import "./admin-list.css";

type Column = {
  label: string;
  width?: string;
  className?: string;
  title?: string;
  actions?: boolean;
};

type AdminListProps<Row> = {
  label: string;
  className?: ComponentProps<typeof Table>["className"];
  columns: readonly Column[];
  columnGroup?: { label: string; start: number; count: number; title?: string };
  rows: readonly Row[];
  rowKey: (row: Row) => Key;
  rowClassName?: (row: Row) => string | undefined;
  renderCells: (row: Row) => ReactNode;
  loading?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
  emptyMessage: string;
};

export function AdminList<Row>({
  label, className, columns, columnGroup, rows, rowKey, rowClassName, renderCells, loading, errorMessage, onRetry, emptyMessage,
}: AdminListProps<Row>) {
  const showSkeleton = loading && !errorMessage && rows.length === 0;
  const groups = columnGroup ? [
    columns.slice(0, columnGroup.start),
    columns.slice(columnGroup.start, columnGroup.start + columnGroup.count),
    columns.slice(columnGroup.start + columnGroup.count),
  ] : [columns];
  const heading = ({ label, className, title, actions }: Column, rowSpan?: number) => (
    <TableHead key={label} className={cn(className, actions && "admin-list-actions-heading")} title={title}
      rowSpan={rowSpan} scope="col">{label}</TableHead>
  );
  return (
    <div className="min-w-0 border border-border">
      {loading && <span className="sr-only" role="status">{tr("正在加载")}{label}…</span>}
      <Table aria-label={label} aria-busy={loading} className={cn(
        "admin-list table-fixed [&_thead_th]:border-b [&_thead_th]:border-border [&_tbody_tr:not(:last-child)_td]:border-b [&_tbody_tr:not(:last-child)_td]:border-border",
        className,
      )}>
        {groups.filter((group) => group.length).map((group) => (
          <colgroup key={group[0].label}>
            {group.map(({ label, width }) => <col key={label} style={{ width }} />)}
          </colgroup>
        ))}
        <TableHeader className="bg-muted/50 text-muted-foreground">
          {columnGroup ? (
            <>
              <TableRow>
                {groups[0].map((column) => heading(column, 2))}
                <TableHead colSpan={columnGroup.count} scope="colgroup" title={columnGroup.title} className="text-center">{columnGroup.label}</TableHead>
                {groups[2].map((column) => heading(column, 2))}
              </TableRow>
              <TableRow>{groups[1].map((column) => heading(column))}</TableRow>
            </>
          ) : <TableRow>{columns.map((column) => heading(column))}</TableRow>}
        </TableHeader>
        <TableBody>
          {!errorMessage && rows.map((row) => (
            <TableRow key={rowKey(row)} className={cn("h-[52px] focus-within:bg-muted/50", rowClassName?.(row))}>
              {renderCells(row)}
            </TableRow>
          ))}
          {showSkeleton && [0, 1, 2].map((row) => (
            <TableRow key={row} className="h-[52px]" aria-hidden="true">
              {columns.map(({ label, className, actions }) => (
                <TableCell key={label} className={cn(className, actions && "admin-list-actions-heading")}>
                  <Skeleton className="inline-block h-3 w-full max-w-24 align-middle motion-reduce:animate-none" />
                </TableCell>
              ))}
            </TableRow>
          ))}
          {!showSkeleton && (errorMessage || !rows.length) && (
            <TableRow>
              <TableCell colSpan={columns.length} className="py-10 text-center text-muted-foreground">
                {errorMessage ? (
                  <span role="alert">
                    {errorMessage} {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>{tr("重试")}</Button>}
                  </span>
                ) : emptyMessage}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

export function AdminListActions({ children }: { children: ReactNode }) {
  return (
    <TableCell className="admin-list-actions-cell">
      <div className="admin-list-actions">{children}</div>
    </TableCell>
  );
}
