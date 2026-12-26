import { defineConfig } from "astro/config";

import { serve } from "./src/integrations/serve";
import { playgroundExamples } from "./src/lib/markdown";
import { SITE_URL } from "./src/lib/site";

/** Where the build goes. Two builds at once each need their own. */
const dist = process.env.SITE_DIST ?? "dist";

export default defineConfig({
  site: SITE_URL,
  output: "static",
  outDir: `./${dist}/site`,
  cacheDir: `./node_modules/.cache/${dist}`,
  trailingSlash: "ignore",
  build: { format: "directory", assets: "_astro", inlineStylesheets: "never" },
  devToolbar: { enabled: false },
  vite: {
    cacheDir: `./node_modules/.vite/${dist}`,
    // The content policy refuses scripts inside the page, so even a small one is a file.
    build: { assetsInlineLimit: 0 },
  },
  integrations: [serve()],
  markdown: {
    // The stylesheet names the colours, so that a page needs no second highlighting for dark mode.
    shikiConfig: { theme: "css-variables", transformers: [playgroundExamples] },
  },
});
