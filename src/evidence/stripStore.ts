// 扫描带证据加载器。
//
// 设计要点：
// 1. 证据最小化：只按“扫描带”下载，单题裁剪图与整纸图都不进发布产物；
//    冷开第 1 题只会拉取第 0 带（约 80 KiB），而不是 292 KiB 的整纸。
// 2. 三级缓存：内存 Map（同条往返不产生请求）→ Cache API（重开页面零请求）→ 网络。
// 3. 同 key 请求合并，避免快速切题时重复下载同一条带。
// 4. 每次实收字节都记账，验收脚本直接读取 window.__EVIDENCE_LEDGER__ 核对流量。

export type StripSource = 'network' | 'cache-api' | 'memory';

export interface LoadedStrip {
  key: string;
  bitmap: ImageBitmap;
  bytes: number;
  source: Exclude<StripSource, 'memory'>;
}

interface LedgerRow {
  key: string;
  bytes: number;
  source: StripSource;
  at: number;
}

const CACHE_NAME = 'answer-sheet-evidence-v1';
const memory = new Map<string, LoadedStrip>();
const inflight = new Map<string, Promise<LoadedStrip>>();
const ledger: LedgerRow[] = [];

let cachePromise: Promise<Cache | null> | undefined;

function stripKey(card: string, revision: string, band: number): string {
  return `${card}-${revision}-strip${band}`;
}

function stripUrl(key: string): string {
  // 相对路径配合 Vite 的 base './'，站点放在任意子目录下都可用。
  return `./scans/${key}.png`;
}

function openCache(): Promise<Cache | null> {
  if (cachePromise === undefined) {
    cachePromise =
      typeof caches !== 'undefined'
        ? caches.open(CACHE_NAME).catch(() => null)
        : Promise.resolve(null);
  }
  return cachePromise;
}

function record(row: LedgerRow): void {
  ledger.push(row);
  const w = window as unknown as { __EVIDENCE_LEDGER__?: LedgerRow[] };
  w.__EVIDENCE_LEDGER__ = ledger;
}

export function getLedger(): readonly LedgerRow[] {
  return ledger;
}

export function networkBytesReceived(): number {
  return ledger.filter((r) => r.source === 'network').reduce((sum, r) => sum + r.bytes, 0);
}

export function isStripCached(card: string, revision: string, band: number): boolean {
  return memory.has(stripKey(card, revision, band));
}

async function loadFromNetwork(key: string): Promise<LoadedStrip> {
  const res = await fetch(stripUrl(key));
  if (!res.ok) throw new Error(`扫描带 ${key} 下载失败：HTTP ${res.status}`);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob);

  // 放入 Cache API，重开页面时可完全离线还原保存时的纸面。
  const cache = await openCache();
  if (cache) cache.put(new URL(stripUrl(key), document.baseURI), new Response(blob, { headers: res.headers })).catch(() => undefined);

  const loaded: LoadedStrip = { key, bitmap, bytes: blob.size, source: 'network' };
  memory.set(key, loaded);
  record({ key, bytes: blob.size, source: 'network', at: performance.now() });
  return loaded;
}

/** 下载（或取回缓存）一条扫描带；同一 key 的并发调用共享同一个 Promise。 */
export function loadStrip(card: string, revision: string, band: number): Promise<LoadedStrip> {
  const key = stripKey(card, revision, band);
  const hit = memory.get(key);
  if (hit) {
    record({ key, bytes: 0, source: 'memory', at: performance.now() });
    return Promise.resolve(hit);
  }
  const running = inflight.get(key);
  if (running) return running;

  const task = (async (): Promise<LoadedStrip> => {
    const cache = await openCache();
    const absolute = new URL(stripUrl(key), document.baseURI);
    const cached = cache ? await cache.match(absolute).catch(() => undefined) : undefined;
    if (cached) {
      const blob = await cached.blob();
      const bitmap = await createImageBitmap(blob);
      const loaded: LoadedStrip = { key, bitmap, bytes: blob.size, source: 'cache-api' };
      memory.set(key, loaded);
      record({ key, bytes: 0, source: 'cache-api', at: performance.now() });
      return loaded;
    }
    return loadFromNetwork(key);
  })();

  inflight.set(key, task);
  task.finally(() => inflight.delete(key));
  return task;
}

/**
 * 可中断的包装：调用方切换目标时 abort 旧请求，旧纸面数据即被丢弃，
 * 但共享的底层下载不会被撤销（下一个目标仍可复用）。
 */
export function loadStripUntil(
  card: string,
  revision: string,
  band: number,
  signal: AbortSignal,
): Promise<LoadedStrip> {
  if (signal.aborted) return Promise.reject(new DOMException('已切换到新题', 'AbortError'));
  return new Promise<LoadedStrip>((resolve, reject) => {
    const onAbort = (): void => reject(new DOMException('已切换到新题', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    loadStrip(card, revision, band).then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        signal.aborted ? onAbort() : resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        signal.aborted ? onAbort() : reject(e);
      },
    );
  });
}

/** 低优先级预取，仅在阅卷点接近条带边界时由界面调用；失败静默。 */
export function prefetchStrip(card: string, revision: string, band: number): void {
  if (band < 0 || band > 3 || memory.has(stripKey(card, revision, band))) return;
  const kick = (): void => void loadStrip(card, revision, band).catch(() => undefined);
  if (typeof requestIdleCallback === 'function') requestIdleCallback(kick, { timeout: 800 });
  else setTimeout(kick, 0);
}
