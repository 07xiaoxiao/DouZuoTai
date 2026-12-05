import { tr } from '../context/language/locale';
import { museService } from './muse-admin';

export const museApiBaseUrl = museService + '/v1';
export const museApiTestEndpoint = '/api/local-admin/muse-api-test';
export const museApiTestRoutes = {
  models: { label: tr("模型列表"), method: 'GET', path: '/models', model: null, taskPath: null },
  chat: { label: tr("对话"), method: 'POST', path: '/chat/completions', model: 'muse-spark', taskPath: null },
  image: { label: tr("生图"), method: 'POST', path: '/images/tasks', model: 'muse-image', taskPath: '/images/tasks/' },
  video: { label: tr("视频"), method: 'POST', path: '/videos', model: 'muse-video', taskPath: '/videos/' },
} as const;

export type MuseApiTestKind = keyof typeof museApiTestRoutes;
export type MuseApiTestResult = { status: number; statusText: string; data: unknown };
