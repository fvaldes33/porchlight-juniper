import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    reactRouter(),
  ],
  resolve: {
    tsconfigPaths: true,
  },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            // The admin's body editor (lazy, see sections-editor.tsx) is
            // Tiptap on ProseMirror: give ProseMirror its own chunk so the
            // two download side by side instead of as one 530 kB file.
            codeSplitting: {
              groups: [{ name: "prosemirror", test: /node_modules[\\/]prosemirror-/ }],
            },
          },
        },
      },
    },
  },
});
