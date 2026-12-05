import { defineConfig } from 'vite';

/* base './' keeps every asset path relative, so the build works from
   https://<user>.github.io/<repo>/ and from any sub-folder or file share. */
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 900,
  },
});
