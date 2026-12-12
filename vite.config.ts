/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Tests read the stylesheet layers as text (src/ui/designSystem.test.tsx); Vitest stubs other CSS.
  test: { css: { include: [/src\/styles(\.css|\/)/] } },
});
