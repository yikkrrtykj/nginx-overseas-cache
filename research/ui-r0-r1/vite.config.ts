import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  base: "./",
  build: {
    rollupOptions: {
      input: {
        native: fileURLToPath(new URL("./native/index.html", import.meta.url)),
        react: fileURLToPath(new URL("./react/index.html", import.meta.url)),
      },
    },
  },
});
