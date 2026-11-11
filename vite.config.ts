import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

/**
 * Lovable stores uploaded media as pointer files (src/assets/*.asset.json) whose "url" is a
 * path on the published site, e.g. "/__l5e/assets-v1/<id>/usdc-logo.jpg". That path resolves
 * on the hosted web app, but a native build that loads its bundle from the device
 * (https://localhost) has nothing at that path, so every such image, video and sound is missing.
 *
 * For local native builds only, this rewrites each pointer to an absolute URL on the published
 * site. Hosted Lovable builds are untouched because the switch below is never set there.
 */
const absoluteLovableAssets = (origin: string): Plugin => ({
  name: "idia-absolute-lovable-assets",
  enforce: "pre",
  transform(code, id) {
    if (!id.split("?")[0].endsWith(".asset.json")) return null;
    try {
      const pointer = JSON.parse(code);
      if (typeof pointer?.url === "string" && pointer.url.startsWith("/")) {
        pointer.url = origin.replace(/\/+$/, "") + pointer.url;
        return { code: JSON.stringify(pointer), map: null };
      }
    } catch {
      // Not valid JSON: leave it for Vite to report.
    }
    return null;
  },
});

export default defineConfig(({ mode }) => {
  // Read every variable in .env (not only VITE_*); nothing here is exposed to the client bundle.
  const env = loadEnv(mode, process.cwd(), "");
  // Same switch capacitor.config.ts uses: "false" means the app is served from the local dist/ build.
  const isLocalNativeBuild = env.CAPACITOR_USE_LOVABLE === "false";
  const assetOrigin = env.NATIVE_ASSET_ORIGIN || "https://life.thebigidia.com";

  return {
    plugins: [react(), ...(isLocalNativeBuild ? [absoluteLovableAssets(assetOrigin)] : [])],
    resolve: {
      alias: { "@": path.resolve(__dirname, "./src") },
    },
    // Use a relative base to ensure the native WKWebView finds assets locally
    base: "./",
    build: {
      outDir: "dist",
      emptyOutDir: true,
      sourcemap: false, // Disable for production stabilization
      rollupOptions: {
        output: {
          // SURGICAL FIX: Vite 8 / Rolldown requires a function, not an object.
          // This isolates React and Lucide into a vendor chunk to prevent iOS crashes.
          manualChunks(id) {
            if (
              id.includes('node_modules/react') || 
              id.includes('node_modules/react-dom') || 
              id.includes('node_modules/lucide-react')
            ) {
              return 'vendor';
            }
          }
        },
      },
    },
  };
});
