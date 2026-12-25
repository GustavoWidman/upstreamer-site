import { defineConfig } from "astro/config";

import { serve } from "./src/integrations/serve";
import { playgroundExamples } from "./src/lib/markdown";
import { SITE_URL } from "./src/lib/site";

export default defineConfig({
  site: SITE_URL,
  output: "static",
  outDir: "./dist/site",
  trailingSlash: "ignore",
  build: { format: "directory", assets: "_astro", inlineStylesheets: "never" },
  devToolbar: { enabled: false },
  integrations: [serve()],
  markdown: {
    // The stylesheet names the colours, so that a page needs no second highlighting for dark mode.
    shikiConfig: { theme: "css-variables", transformers: [playgroundExamples] },
  },
});
