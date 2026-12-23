// Preload (tsx -r) for tests that run the app's own data modules against a throwaway PGlite
// database: the Supabase clients become globalThis.__db (see _pglite-client.ts), notifications
// do nothing, and the network is closed so nothing can reach a real project.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- tsx -r needs a CommonJS file
const M = require("node:module");
const original = M._load;
globalThis.fetch = () => {
  throw new Error("network is closed in this test");
};
M._load = function (id, ...rest) {
  if (id === "server-only") return {};
  if (id === "next/cache") return { revalidatePath() {}, revalidateTag() {}, updateTag() {}, unstable_cache: (f) => f };
  if (/supabase[\\/](admin|server)$/.test(id)) return { createAdminClient: () => globalThis.__db, createClient: async () => globalThis.__db };
  if (/notifications[\\/]/.test(id)) {
    return new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : k === "then" ? undefined : () => undefined) });
  }
  return original.call(this, id, ...rest);
};
