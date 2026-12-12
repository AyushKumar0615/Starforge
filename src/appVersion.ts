// App version shown in reports (M22). Vite replaces __APP_VERSION__ at build time (vite.config.ts) with
// package.json's version, plus the commit when the build host provides one (e.g. Vercel). Unbundled code
// falls back to "dev".
declare const __APP_VERSION__: string | undefined;
export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
