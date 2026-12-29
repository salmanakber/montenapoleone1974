import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function copyDirFiltered(src: string, dest: string, skipDirNames: Set<string>): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, {recursive: true});
  for (const entry of fs.readdirSync(src, {withFileTypes: true})) {
    if (skipDirNames.has(entry.name)) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirFiltered(from, to, skipDirNames);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

export default defineConfig(() => {
  return {
    // Heavy /media + /size-guides are served from public/ by Express — skip copying into dist.
    publicDir: false as const,
    plugins: [
      react(),
      tailwindcss(),
      {
        // Put CSS before the module script so first paint isn't an unstyled text dump
        // while the large JS bundle downloads/parses.
        name: 'css-before-module-scripts',
        apply: 'build',
        enforce: 'post',
        transformIndexHtml(html: string) {
          const links = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/gi)].map((m) => m[0]);
          const appCss = links.filter((l) => l.includes('/assets/'));
          if (!appCss.length) return html;
          let next = html;
          for (const link of appCss) next = next.replace(link, '');
          const bundle = appCss.join('\n    ');
          return next.replace(/(<script\b[^>]*type="module"[^>]*>)/i, `${bundle}\n    $1`);
        },
      },
      {
        name: 'copy-public-except-heavy-media',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          const publicDir = path.resolve(__dirname, 'public');
          if (!fs.existsSync(distDir) || !fs.existsSync(publicDir)) return;
          copyDirFiltered(publicDir, distDir, new Set(['media', 'size-guides', 'product-videos']));
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: ['react', 'react-dom', 'three'],
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'motion/react', 'lucide-react', 'three'],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
