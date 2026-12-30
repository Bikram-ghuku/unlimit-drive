import { defineConfig, loadEnv, type Plugin } from 'vite';

/** Writes sitemap.xml with today's date for the address in .env. */
const sitemap = (url: string): Plugin => ({
  name: 'sitemap', apply: 'build',
  generateBundle() {
    this.emitFile({
      type: 'asset', fileName: 'sitemap.xml',
      source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${[url, url + 'iitkgp/'].map((u) => `<url><loc>${u}</loc><lastmod>${new Date().toISOString().slice(0, 10)}</lastmod></url>`).join('\n  ')}\n</urlset>\n`,
    });
  },
});

/** Writes iitkgp/index.html: the same game, with its own title and description, opening on the campus map. */
const campusPage = (url: string): Plugin => ({
  name: 'campus-page', apply: 'build', enforce: 'post',
  generateBundle: {
    order: 'post',
    handler(_, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset') throw new Error('index.html was not built');
      const title = 'IIT Kharagpur campus driving game: Unlimited Drive';
      const text = 'Drive around the IIT Kharagpur campus in your browser. Real roads, halls and departments from Puri Gate to the Main Building, with races. Free, no download.';
      const swap = (html: string, from: RegExp, to: string) => { if (!from.test(html)) throw new Error(`index.html has no ${from}`); return html.replace(from, to); };
      let html = String(page.source);
      html = swap(html, /<meta charset="utf-8" \/>/, '$&\n  <base href="../" />');
      html = swap(html, /<title>.*?<\/title>/, `<title>${title}</title>`);
      html = swap(html, /(<meta property="og:title" content=")[^"]*/, `$1${title}`);
      html = swap(html, /(<meta name="description" content=")[^"]*/, `$1${text}`);
      html = swap(html, /(<meta property="og:description" content=")[^"]*/, `$1${text}`);
      html = swap(html, /(<link rel="canonical" href=")[^"]*/, `$1${url}iitkgp/`);
      html = swap(html, /(<meta property="og:url" content=")[^"]*/, `$1${url}iitkgp/`);
      this.emitFile({ type: 'asset', fileName: 'iitkgp/index.html', source: html });
    },
  },
});

export default defineConfig(({ mode }) => {
 const url = loadEnv(mode, process.cwd()).VITE_SITE_URL;
 return {
  base: './', // works under any path, such as /car/
  plugins: [sitemap(url), campusPage(url)],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  worker: { format: 'es' },
 };
});
