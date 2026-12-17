/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** URL de base de l'API (par défaut « /api », relayé par le proxy Vite ou le reverse proxy). */
  readonly VITE_API_URL?: string;
}

/** Version de l'interface chargée dans le navigateur (injectée à la construction). */
declare const __APP_VERSION__: string;

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
