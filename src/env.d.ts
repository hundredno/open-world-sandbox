/// <reference types="vite/client" />

declare const __COMMIT__: string;
declare const __OFFLINE__: boolean;
declare const __BUILD_TIME__: string;

declare module 'virtual:offline-maps' {
  const files: Record<string, string>;
  export default files;
}
