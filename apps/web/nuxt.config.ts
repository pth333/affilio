import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';

// Affilio web. SPA thuần: mọi dữ liệu lấy qua /api (Caddy proxy ở prod, devProxy ở dev).
// Auto-import: ref/computed/… (Vue), composables/, utils/ & api/ (named export), components/ (mọi thư mục con, không tiền tố).
export default defineNuxtConfig({
  // Chỉ đưa quy tắc thuần vào SPA, tránh kéo theo Drizzle và Temporal.
  alias: { '#affilio-state': fileURLToPath(new URL('../../packages/core/src/state.ts', import.meta.url)) },
  modules: ['@pinia/nuxt', '@nuxt/ui'],
  // Sáng/tối do app tự quản (composables/useTheme.ts); font đã nạp qua <link> bên dưới.
  ui: { colorMode: false, fonts: false },
  vite: { plugins: [tailwindcss()] },
  compatibilityDate: '2026-11-01',
  ssr: false,
  devtools: { enabled: false },
  css: ['~/assets/main.css'],
  components: [{ path: '~/components', pathPrefix: false }],
  // api/: mỗi tài nguyên một file (video.ts, product.ts…), tự import như utils/.
  imports: { dirs: ['api'] },
  app: {
    head: {
      title: 'Affilio',
      htmlAttrs: { lang: 'vi' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'theme-color', content: '#fbf5ed' },
      ],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400..700&family=Dancing+Script:wght@400..700&family=Inter:wght@400..800&family=Lora:wght@400..700&family=Montserrat:wght@400..700&family=Nunito:wght@400..700&family=Oswald:wght@400..700&family=Playfair+Display:wght@400..700&display=swap',
        },
      ],
    },
  },
  nitro: {
    // Dùng 127.0.0.1 thay vì localhost: Node ưu tiên ::1, dễ trúng process khác đang giữ [::]:cổng.
    devProxy: {
      '/api': { target: `${process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3100'}/api`, changeOrigin: true },
    },
  },
  typescript: { strict: true },
});
