import useSWR from 'swr';
import { museRequest } from './muse-admin';
import type { MenuSettingsSnapshot } from '@/layouts/full/vertical/sidebar/management-menu';

export const menuSettingsEndpoint = '/api/local-admin/menu-settings';
const getMenuSettings = (url: string) => museRequest<MenuSettingsSnapshot>(url);

export function useMenuSettings() {
  return useSWR(menuSettingsEndpoint, getMenuSettings);
}
