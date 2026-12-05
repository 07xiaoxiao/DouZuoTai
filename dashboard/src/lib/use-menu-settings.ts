import useSWR from 'swr';
import { adminRequest } from './admin-request';
import type { MenuSettingsSnapshot } from '@/layouts/full/vertical/sidebar/management-menu';

export const menuSettingsEndpoint = '/api/local-admin/menu-settings';
const getMenuSettings = (url: string) => adminRequest<MenuSettingsSnapshot>(url);

export function useMenuSettings() {
  return useSWR(menuSettingsEndpoint, getMenuSettings);
}
