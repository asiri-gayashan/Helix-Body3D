/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `true` in builds that may fall back to the demo shapes when the atlas is missing (CI). */
  readonly VITE_DEMO_FALLBACK?: string;
}
