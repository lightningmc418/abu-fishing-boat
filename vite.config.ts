import { defineConfig } from 'vite';

/**
 * `base` 用相对路径 `./`：产物可以直接丢进 GitHub Pages 的项目页
 * （`https://<user>.github.io/<repo>/`）、Cloudflare Pages，或任意子目录，
 * 也能本地直接开 `dist/index.html`，不必按仓库名去改配置。
 *
 * 代价是**代码里不能再写 `/fish/xxx.png` 这种根绝对路径**——那会指到域名根，
 * 项目页下面必然 404。所有运行时资源统一拼 `import.meta.env.BASE_URL`
 * （见 fish/fish.ts、ui/fishimg.ts、scene/sky.ts）。
 */
export default defineConfig({
  base: './',
  server: {
    port: 5173,
    host: '127.0.0.1',
    strictPort: false,
  },
  build: {
    target: 'es2022',
  },
});
