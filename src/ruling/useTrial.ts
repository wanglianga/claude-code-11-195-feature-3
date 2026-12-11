// 试算调度钩子：
// - 阈值滑杆快速连续挪动时用 requestAnimationFrame 合帧，同一帧内的多次挪动
//   只按最新阈值试算一次，避免积压的全量扫描阻塞主线程；
// - 结果按“阈值 × 查看范围”缓存：同一阈值切换对照/可应用/历史列表时，
//   命中缓存即零重新读取（recordsRead = 0），只换展示；
// - 每次交付（含缓存命中）都写入试算台账，记录等待与重新读取的判读数；
// - 应用按钮只在“可应用范围 + 结果已交付且无在途试算”时可用，
//   从机制上保证只能应用当前完整结果。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_NEW_THRESHOLD, type ScopeId, getRecords } from './sample';
import { type TrialResult, runTrial } from './engine';
import { recordTrial } from './ledger';

const CACHE_LIMIT = 24;
type Trigger = 'initial' | 'threshold' | 'scope-switch';

export interface TrialState {
  threshold: number;
  scope: ScopeId;
  result: TrialResult;
  /** 每次请求自增的版本号，验收据此等待“当前请求已交付”。 */
  version: number;
  /** 是否有尚未交付的试算（在途时禁用应用）。 */
  pending: boolean;
}

function cacheKey(threshold: number, scope: ScopeId): string {
  return `${threshold}::${scope}`;
}

export function useTrialEngine() {
  const records = useMemo(() => getRecords(), []);
  const cacheRef = useRef<Map<string, TrialResult>>(new Map());
  const rafRef = useRef<number | null>(null);
  const versionRef = useRef(0);

  // 冷开即完成首次试算（可应用范围、默认阈值 56），首屏直接带完整计数。
  const [state, setState] = useState<TrialState>(() => {
    const initial = runTrial(records, DEFAULT_NEW_THRESHOLD, 'applicable', () => undefined);
    cacheRef.current.set(cacheKey(DEFAULT_NEW_THRESHOLD, 'applicable'), initial);
    recordTrial({
      kind: 'initial',
      threshold: DEFAULT_NEW_THRESHOLD,
      scope: 'applicable',
      recordsRead: initial.recordsRead,
      fromCache: false,
      computeMs: initial.elapsedMs,
    });
    versionRef.current = 1;
    return {
      threshold: DEFAULT_NEW_THRESHOLD,
      scope: 'applicable',
      result: initial,
      version: 1,
      pending: false,
    };
  });

  const flush = useCallback(
    (threshold: number, scope: ScopeId, version: number, kind: Exclude<Trigger, 'initial'>) => {
      rafRef.current = null;
      const key = cacheKey(threshold, scope);
      const cached = cacheRef.current.get(key);
      const started = performance.now();

      let result: TrialResult;
      let fromCache: boolean;
      let recordsRead: number;

      if (cached) {
        // 同阈值同范围已经算过：零重新读取，只做展示切换。
        fromCache = true;
        recordsRead = 0;
        result = { ...cached, fromCache: true, elapsedMs: performance.now() - started, recordsRead: 0 };
      } else {
        let read = 0;
        result = runTrial(records, threshold, scope, (count) => {
          read = count;
        });
        fromCache = false;
        recordsRead = read;
        cacheRef.current.set(key, result);
        if (cacheRef.current.size > CACHE_LIMIT) {
          const oldest = cacheRef.current.keys().next().value;
          if (oldest !== undefined) cacheRef.current.delete(oldest);
        }
      }

      recordTrial({
        kind,
        threshold,
        scope,
        recordsRead,
        fromCache,
        computeMs: result.elapsedMs,
      });

      setState({ threshold, scope, result, version, pending: false });
    },
    [records],
  );

  const request = useCallback(
    (threshold: number, scope: ScopeId, kind: Exclude<Trigger, 'initial'>) => {
      const version = versionRef.current + 1;
      versionRef.current = version;
      setState((prev) => ({ ...prev, threshold, scope, version, pending: true }));
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => flush(threshold, scope, version, kind));
    },
    [flush],
  );

  const setThreshold = useCallback(
    (threshold: number) => {
      if (threshold === state.threshold) return;
      request(threshold, state.scope, 'threshold');
    },
    [request, state.threshold, state.scope],
  );

  const setScope = useCallback(
    (scope: ScopeId) => {
      if (scope === state.scope) return;
      request(state.threshold, scope, 'scope-switch');
    },
    [request, state.threshold, state.scope],
  );

  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  return { state, setThreshold, setScope };
}
