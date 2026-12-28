import { defineConfig, loadEnv, type Plugin } from 'vite';

/** Writes sitemap.xml with today's date for the address in .env. */
const sitemap = (url: string): Plugin => ({
  name: 'sitemap', apply: 'build',
  generateBundle() {
    this.emitFile({
      type: 'asset', fileName: 'sitemap.xml',
      source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${url}</loc><lastmod>${new Date().toISOString().slice(0, 10)}</lastmod></url>\n</urlset>\n`,
    });
  },
});

export default defineConfig(({ mode }) => ({
  base: './', // works under any path, such as /car/
  plugins: [sitemap(loadEnv(mode, process.cwd()).VITE_SITE_URL)],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  worker: { format: 'es' },
}));
