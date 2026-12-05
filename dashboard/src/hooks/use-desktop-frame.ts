import { useEffect } from 'react';
import { isDesktopClient, setDesktopFrame } from '@/lib/desktop-bridge';

export function useDesktopFrame(page: 'auth' | 'dashboard') {
  useEffect(() => {
    if (!isDesktopClient()) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const pixel = canvas.getContext('2d', { willReadFrequently: true });
    if (!pixel) return;

    function colorOf(element: Element | null, fallback: string) {
      if (!element || !pixel) return fallback;
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = getComputedStyle(element).backgroundColor;
      pixel.fillRect(0, 0, 1, 1);
      const [r, g, b, alpha] = pixel.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) return fallback;
      return [r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('');
    }

    let last = '';
    function update() {
      const auth = page === 'auth';
      const fallback = auth ? '111112' : document.documentElement.classList.contains('dark') ? '171717' : 'ffffff';
      const surface = document.querySelector(auth ? '.auth-page' : '[data-slot="sidebar-inset"]');
      const right = colorOf(surface, colorOf(document.body, fallback));
      const brand = auth ? document.querySelector('.auth-brand') : null;
      const width = brand?.getBoundingClientRect().width ?? 0;
      const split = width ? Math.max(0, Math.min(1000, Math.round(width * 1000 / window.innerWidth))) : 0;
      const left = split ? colorOf(brand, right) : right;
      const key = `${left}:${right}:${split}`;
      if (key === last) return;
      last = key;
      setDesktopFrame(left, right, split);
    }

    const themeChanges = new MutationObserver(update);
    themeChanges.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', update);
    update();
    return () => { themeChanges.disconnect(); window.removeEventListener('resize', update); };
  }, [page]);
}
