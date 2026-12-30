import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [cloudflareTest({
    wrangler: { configPath: "./wrangler.jsonc" },
    miniflare: {
      outboundService: "csn-test-outbound",
      workers: [{
        name: "csn-test-outbound",
        modules: true,
        scriptPath: "./src/tests/mock-outbound.js",
      }],
    },
  })],
  test: {
    include: ["src/tests/**/*.test.ts"],
  },
});
