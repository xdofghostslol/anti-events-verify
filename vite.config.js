import { defineConfig } from "vite";

// Vercel runs `vite build` and serves dist/; the files in api/ become serverless functions.
// For local testing, `npm run dev` proxies /api to a local `vercel dev` on port 3000.
export default defineConfig({
  server: { allowedHosts: true, proxy: { "/api": "http://localhost:3000" } }
});
