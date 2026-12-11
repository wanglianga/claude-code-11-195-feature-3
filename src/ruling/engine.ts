// 判读口径引擎：按阈值把四圈灰度差识别为单选 / 双涂（多涂）/ 留空，
// 并比较新旧口径产出“从哪类变成哪类”的分类计数与涉及卡题清单。
//
// 判定规则（与复现附件 app.js 完全一致）：
//   灰度差严格大于阈值（gray > threshold）的圈计为着墨；
//   0 圈着墨 → 留空；1 圈 → 该字母单选；2 圈及以上 → 双涂（多涂）。
// 因此“恰等于阈值”不着墨，是必须逐项核对的边界。

import { LEGACY_THRESHOLD, type RulingRecord, type ScopeId, scopeOf } from './sample';

export type Decision = 'A' | 'B' | 'C' | 'D' | 'double' | 'blank';

type OptionLetter = 'A' | 'B' | 'C' | 'D';
const LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D'];

export const DECISION_LABEL: Record<Decision, string> = {
  A: '单选 A',
  B: '单选 B',
  C: '单选 C',
  D: '单选 D',
  double: '双涂',
  blank: '留空',
};

/** 稳定的分类排列顺序，界面与验收都按此顺序展示。 */
export const DECISION_ORDER: Decision[] = ['A', 'B', 'C', 'D', 'double', 'blank'];

export const SCOPE_LABEL: Record<ScopeId, string> = {
  applicable: '待核可应用（未签字·现行扫描）',
  manual: '人工确认对照（已签字，不计入应用）',
  legacy: '旧扫描历史（已被新扫描替代，不计入应用）',
};

/** 单圈判定：严格大于阈值才着墨，等于阈值不着墨。 */
export function isMarked(gray: number, threshold: number): boolean {
  return gray > threshold;
}

/**
 * 阈值判定（零分配热路径，24000 条 × 每帧一次）：
 * 只数着墨圈数并记住第一个着墨位置，不构造中间数组。
 */
export function decide(scores: readonly number[], threshold: number): Decision {
  let marked = 0;
  let first = -1;
  for (let i = 0; i < 4; i += 1) {
    if (scores[i] > threshold) {
      if (marked === 0) first = i;
      marked += 1;
    }
  }
  if (marked === 0) return 'blank';
  if (marked > 1) return 'double';
  return LETTERS[first];
}

export interface ChangeRow {
  index: number;
  card: number;
  question: number;
  revision: 'r1' | 'r2';
  scope: ScopeId;
  edge: RulingRecord['edge'];
  before: Decision;
  after: Decision;
  scores: [number, number, number, number];
}

export interface TrialResult {
  /** 本次试算使用的新阈值。 */
  threshold: number;
  /** 查看范围。 */
  scope: ScopeId;
  /** 从哪类→哪类的计数，键为 `${before}→${after}`，只含有变化的分类。 */
  transitionCounts: Record<string, number>;
  /** 变化的卡题明细，顺序与全量扫描顺序一致。 */
  changes: ChangeRow[];
  /** 该范围在新旧口径下各自的完整分类计数（含未变化项），供“完整计数”核对。 */
  legacyCounts: Record<Decision, number>;
  nextCounts: Record<Decision, number>;
  /** 该范围记录总数与其中发生变化的数量。 */
  scopeTotal: number;
  changedTotal: number;
  /** 本次试算实际重新读取（参与判定比较）的判读条数。 */
  recordsRead: number;
  /** 本次试算耗时（ms，performance.now 口径）。 */
  elapsedMs: number;
  /** 结果是否来自缓存（切换查看范围而阈值不变时命中，不重新扫描）。 */
  fromCache: boolean;
}

function emptyDecisionCounts(): Record<Decision, number> {
  return { A: 0, B: 0, C: 0, D: 0, double: 0, blank: 0 };
}

/**
 * 全量试算：在指定查看范围内，对每条记录比较旧阈值 45 与新阈值的判定。
 * 每次读取都通过 readObserver 记账，验收据此核对“需要重新读取的判读数”。
 */
export function runTrial(
  records: readonly RulingRecord[],
  threshold: number,
  scope: ScopeId,
  readObserver: (count: number) => void,
): TrialResult {
  const start = performance.now();
  const transitionCounts: Record<string, number> = {};
  const legacyCounts = emptyDecisionCounts();
  const nextCounts = emptyDecisionCounts();
  const changes: ChangeRow[] = [];
  let scopeTotal = 0;
  let recordsRead = 0;

  for (const item of records) {
    const itemScope = scopeOf(item);
    if (itemScope !== scope) continue;
    scopeTotal += 1;
    recordsRead += 1; // 每条范围内记录都要重新读取四圈灰度并做两次判定
    const before = decide(item.scores, LEGACY_THRESHOLD);
    const after = decide(item.scores, threshold);
    legacyCounts[before] += 1;
    nextCounts[after] += 1;
    if (before === after) continue;
    const key = `${before}→${after}`;
    transitionCounts[key] = (transitionCounts[key] ?? 0) + 1;
    changes.push({
      index: item.index,
      card: item.card,
      question: item.question,
      revision: item.revision,
      scope: itemScope,
      edge: item.edge,
      before,
      after,
      scores: item.scores,
    });
  }

  readObserver(recordsRead);
  return {
    threshold,
    scope,
    transitionCounts,
    changes,
    legacyCounts,
    nextCounts,
    scopeTotal,
    changedTotal: changes.length,
    recordsRead,
    elapsedMs: performance.now() - start,
    fromCache: false,
  };
}

export function transitionKey(before: Decision, after: Decision): string {
  return `${before}→${after}`;
}
