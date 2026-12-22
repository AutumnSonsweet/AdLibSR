import { defineConfig, type Plugin } from 'vite';

/**
 * What the built page may load: its own files and nothing else. Pictures never leave the
 * browser. The dev server injects inline scripts and styles, so it goes without.
 */
const CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function contentPolicy(): Plugin {
  return {
    name: 'adlibsr-csp',
    transformIndexHtml: {
      order: 'pre',
      handler: (html, { server }) =>
        html.replace(
          '<!--csp-->',
          server ? '' : `<meta http-equiv="Content-Security-Policy" content="${CONTENT_POLICY}" />`,
        ),
    },
  };
}

export default defineConfig({
  // Relative, so the built page works from any folder or path.
  base: './',
  plugins: [contentPolicy()],
  build: {
    target: ['es2022', 'safari16.4', 'chrome113', 'firefox115', 'edge113'],
    cssTarget: ['safari16.4', 'chrome113', 'firefox115', 'edge113'],
    // The polyfill would fetch() modules from places the content policy may not allow.
    modulePreload: { polyfill: false },
  },
});
