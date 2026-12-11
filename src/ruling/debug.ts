// 验收调试桥：把试算域的纯函数与样本常量挂到 window，供 Playwright 在页面内
// 逐项核对“等于阈值 / 两圈同明暗 / 人工确认 / 修订替换”等边界，不参与业务渲染。

import {
  EDGE_INDICES,
  LEGACY_THRESHOLD,
  THRESHOLD_MAX,
  THRESHOLD_MIN,
  getRecords,
  scopeOf,
} from './sample';
import { decide, runTrial } from './engine';

export interface RulingDebugBridge {
  getRecords: typeof getRecords;
  scopeOf: typeof scopeOf;
  decide: typeof decide;
  runTrial: typeof runTrial;
  LEGACY_THRESHOLD: number;
  EDGE_INDICES: typeof EDGE_INDICES;
  THRESHOLD_MIN: number;
  THRESHOLD_MAX: number;
}

export function installRulingDebug(): void {
  const w = window as unknown as { __RULING_DEBUG__?: RulingDebugBridge };
  w.__RULING_DEBUG__ = {
    getRecords,
    scopeOf,
    decide,
    runTrial,
    LEGACY_THRESHOLD,
    EDGE_INDICES,
    THRESHOLD_MIN,
    THRESHOLD_MAX,
  };
}
