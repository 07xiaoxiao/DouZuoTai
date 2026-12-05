import { Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { getUiLanguage, tr } from '@/context/language/locale';
import './mobile-records.css';

const integer = new Intl.NumberFormat(getUiLanguage());
const dateTime = new Intl.DateTimeFormat(getUiLanguage(), {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function formatRecordCount(value: number) {
  return integer.format(value);
}

export function MobileRecordTime({ value }: { value: number }) {
  const date = new Date(value * 1000);
  return value && Number.isFinite(date.getTime())
    ? <time dateTime={date.toISOString()}>{dateTime.format(date)}</time>
    : <span>—</span>;
}

export function MobileRecordStatus({ tone, children }: {
  tone: 'success' | 'failure' | 'processing' | 'neutral';
  children: ReactNode;
}) {
  return <span className="mobile-record-status" data-tone={tone}><i aria-hidden="true" />{children}</span>;
}

export function MobileRecordsToolbar({ label, value, onChange, filter, count, refresh, action }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  filter: ReactNode;
  count: string;
  refresh?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mobile-record-toolbar">
      <div className="mobile-record-search" role="search">
        <label>
          <Search aria-hidden="true" />
          <input type="search" aria-label={label} placeholder={label} value={value} maxLength={120}
            onChange={(event) => onChange(event.target.value)} />
        </label>
        {refresh}
      </div>
      <div className="mobile-record-filters">
        {filter}
        <span className="mobile-record-count" aria-live="polite">{count}</span>
        {action}
      </div>
    </div>
  );
}

export function MobileRecordMessage({ error, loading, empty, retry }: {
  error?: string;
  loading: boolean;
  empty: string;
  retry: () => void;
}) {
  return <div className="mobile-record-message" role={error ? 'alert' : 'status'}>
    {error ? <>{error} <Button variant="outline" size="sm" onClick={retry}>{tr("重试")}</Button></>
      : loading ? tr("加载中…") : empty}
  </div>;
}
