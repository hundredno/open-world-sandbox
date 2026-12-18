// Loads baked map files: over HTTP for the web build, or from the inlined bundle in the
// single-file offline build (gzip + base64, decompressed with DecompressionStream).

let offline: Record<string, string> | null = null;

async function offlineBundle(): Promise<Record<string, string>> {
  if (!offline) offline = (await import('virtual:offline-maps')).default as Record<string, string>;
  return offline;
}

async function gunzipBase64(b64: string): Promise<ArrayBuffer> {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export async function loadMapFile(path: string): Promise<ArrayBuffer> {
  if (__OFFLINE__) {
    const b = await offlineBundle();
    const entry = b[path];
    if (!entry) throw new Error(`offline map file missing: ${path}`);
    return gunzipBase64(entry);
  }
  const res = await fetch(`maps/${path}`);
  if (!res.ok) throw new Error(`map file ${path}: ${res.status}`);
  return res.arrayBuffer();
}

export async function loadMapJson<T>(path: string): Promise<T> {
  const buf = await loadMapFile(path);
  return JSON.parse(new TextDecoder().decode(buf)) as T;
}
