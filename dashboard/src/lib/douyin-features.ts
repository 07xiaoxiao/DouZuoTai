import operations from './douyin-operations.json';

export const featurePages = {
  publish: { label: '作品发布', path: '/admin/douyin-publish' },
  search: { label: '内容搜索', path: '/admin/douyin-search' },
  comments: { label: '评论管理', path: '/admin/douyin-comments' },
  history: { label: '历史与收藏', path: '/admin/douyin-history' },
  profile: { label: '账号资料', path: '/admin/douyin-profile' },
  detail: { label: '作品详情', path: '/admin/douyin-detail' },
  avatar: { label: 'AI 分身', path: '/admin/douyin-avatar' },
} as const;

export const workPages = [
  { label: '作品列表', path: '/admin/works' },
  featurePages.detail,
  featurePages.comments,
] as const;

export type FeatureGroup = keyof typeof featurePages;
export type FeatureField = { id: string; label: string; kind: 'text' | 'choice' | 'id' | 'video' | 'textarea' | 'mediaId';
  options?: Record<string, string>; max?: number; optional?: boolean };
type Operation = { group: FeatureGroup; label: string; args: string[]; list?: string[]; details?: boolean; write?: boolean;
  fields: FeatureField[]; retired?: boolean; localMedia?: 'video' | 'image' };
export const douyinOperations = operations as Record<string, Operation>;
export const retiredFeatureLabel = '官方已下架';

export function featureAvailability(group: FeatureGroup) {
  const entries = Object.values(douyinOperations).filter((operation) => operation.group === group);
  if (!entries.some(({ retired }) => retired)) return undefined;
  return entries.every(({ retired }) => retired) ? retiredFeatureLabel : '部分已下架';
}

export function featureAvailabilityForPath(path: string) {
  const entry = Object.entries(featurePages).find(([, page]) => page.path === path);
  return entry ? featureAvailability(entry[0] as FeatureGroup) : undefined;
}

export function isFeatureGroup(value: string): value is FeatureGroup { return Object.prototype.hasOwnProperty.call(featurePages, value); }

export function normalizeFeatureFields(operation: Operation, values: unknown) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return undefined;
  const input = values as Record<string, unknown>;
  if (Object.keys(input).some((key) => !operation.fields.some(({ id }) => id === key))) return undefined;
  const fields: Record<string, string> = {};
  for (const field of operation.fields) {
    const raw = input[field.id];
    if (field.optional && (raw === undefined || raw === '')) { fields[field.id] = ''; continue; }
    if (typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) return undefined;
    let value = raw.trim();
    if (field.kind === 'video' && !/^\d{8,24}$/.test(value)) {
      const match = value.match(/https:\/\/(?:www\.)?douyin\.com\/(?:video|note)\/(\d{8,24})(?!\d)/);
      if (!match) return undefined;
      value = match[1];
    }
    if ((field.kind === 'id' || field.kind === 'video') && !/^\d{8,24}$/.test(value)) return undefined;
    if (field.kind === 'choice' && (!field.options || !Object.prototype.hasOwnProperty.call(field.options, value))) return undefined;
    if (field.kind === 'mediaId' && !/^[A-Za-z0-9_.:/+%=-]{4,1024}$/.test(value)) return undefined;
    if (field.max && value.length > field.max) return undefined;
    fields[field.id] = value;
  }
  return fields;
}

export type FeatureRow = { id: string; title: string; subtitle: string; text: string; url: string | null;
  time: number | null; facts: { label: string; value: string }[] };
export type FeatureQuery = { id: string; status: 'queued' | 'running' | 'done' | 'failed'; rows?: FeatureRow[]; error?: string };
