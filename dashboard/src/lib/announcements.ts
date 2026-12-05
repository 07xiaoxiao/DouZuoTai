import { adminRequest } from './admin-request';

export const announcementsPath = '/api/local-admin/announcements';
export const announcementTypes = { normal: '普通公告', popup: '弹窗公告' } as const;
export type Announcement = {
  id: string;
  title: string;
  body: string;
  kind: keyof typeof announcementTypes;
  publishedAt: number;
  published: boolean;
  revision: number;
  read: boolean;
};
export const fetchAnnouncements = (path: string) => adminRequest<{ records: Announcement[] }>(path);
