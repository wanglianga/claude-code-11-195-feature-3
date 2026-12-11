// 判读口径试算样本：24000 条机器判读的确定性合成数据。
//
// 生成器与复现附件 public/ruling/app.js 逐字对齐（同余公式、卡号/题号取模、
// 人工确认 i%11、旧扫描 i%19、i===1 的两圈同明暗样本），保证与附件可执行口径
// 产出同样的记录。除此之外只追加少量带固定下标的边界样本，用于验收逐项核对
// “等于阈值 / 两圈同明暗”，其余 23996 条与附件完全一致。
//
// 灰度差语义：数值越大表示该圈着墨越深；判定时“灰度差严格大于阈值”才算着墨，
// 即恰等于阈值的一圈不计着墨（与附件 app.js 的 `gray > threshold` 一致）。

export type RulingOption = 'A' | 'B' | 'C' | 'D';

export type ScopeId = 'applicable' | 'manual' | 'legacy';

export interface RulingRecord {
  /** 全局下标 0..23999，也是生成器的随机种子。 */
  index: number;
  /** 卡号 1..800，每卡 30 题。 */
  card: number;
  /** 题号 1..30。 */
  question: number;
  /** 四圈（A/B/C/D）灰度差，取值 20..85。 */
  scores: [number, number, number, number];
  /** 已人工确认（已签字）：只列作对照，不计入可应用数量。 */
  manual: boolean;
  /** 已有新扫描替代的旧扫描记录：仅作历史查看，不计入可应用数量。 */
  superseded: boolean;
  /** 扫描修订：旧扫描为 r1，现行扫描为 r2（与附件 item.old?'r1':'r2' 对齐）。 */
  revision: 'r1' | 'r2';
  /** 边界样本标记，供验收定位，普通记录为 null。 */
  edge: 'tie-pair' | 'equal-legacy' | 'tie-dark' | 'tie-four' | null;
}

export const TOTAL_RECORDS = 24000;
export const QUESTIONS_PER_CARD = 30;
/** 旧判读口径阈值，固定为 45。 */
export const LEGACY_THRESHOLD = 45;
/** 新阈值滑杆默认值与取值范围（与附件一致）。 */
export const DEFAULT_NEW_THRESHOLD = 56;
export const THRESHOLD_MIN = 20;
export const THRESHOLD_MAX = 85;

/**
 * 边界样本下标（均落在可应用范围：非人工确认、非旧扫描）：
 * - 1：[56,56,20,20] 两圈同明暗，且 56 恰为默认新阈值（沿用附件特例）；
 * - 2：[45,20,20,20] 第一圈恰等于旧阈值 45；
 * - 3：[70,70,30,30] 两圈同深，任意中间阈值下都应成双涂；
 * - 4：[33,33,33,33] 四圈同明暗，33 同时是“等于阈值”边界。
 */
export const EDGE_INDICES = {
  tiePair: 1,
  equalLegacy: 2,
  tieDark: 3,
  tieFour: 4,
} as const;

const EDGE_OVERRIDES: Record<number, { scores: [number, number, number, number]; edge: RulingRecord['edge'] }> = {
  [EDGE_INDICES.tiePair]: { scores: [56, 56, 20, 20], edge: 'tie-pair' },
  [EDGE_INDICES.equalLegacy]: { scores: [45, 20, 20, 20], edge: 'equal-legacy' },
  [EDGE_INDICES.tieDark]: { scores: [70, 70, 30, 30], edge: 'tie-dark' },
  [EDGE_INDICES.tieFour]: { scores: [33, 33, 33, 33], edge: 'tie-four' },
};

function baseScores(index: number): [number, number, number, number] {
  // 与附件完全相同的同余生成器；所有参与运算的项均为非负整数。
  const random = (j: number): number =>
    20 + ((index * 71 + (index >>> j) * 13 + j * 29 + (index ^ (j * 817))) % 66);
  return [random(1), random(2), random(3), random(4)];
}

let cached: RulingRecord[] | null = null;

/** 生成（首次）并缓存全部 24000 条判读；纯函数式确定性输出，可重复。 */
export function getRecords(): readonly RulingRecord[] {
  if (cached) return cached;
  const records: RulingRecord[] = new Array(TOTAL_RECORDS);
  for (let i = 0; i < TOTAL_RECORDS; i += 1) {
    const override = EDGE_OVERRIDES[i];
    const manual = i % 11 === 0;
    const superseded = i % 19 === 0;
    records[i] = {
      index: i,
      card: 1 + Math.floor(i / QUESTIONS_PER_CARD),
      question: 1 + (i % QUESTIONS_PER_CARD),
      scores: override ? override.scores : baseScores(i),
      manual,
      superseded,
      revision: superseded ? 'r1' : 'r2',
      edge: override ? override.edge : null,
    };
  }
  cached = records;
  return records;
}

/** 三条互斥且穷尽的查看范围：人工确认优先于旧扫描归入对照。 */
export function scopeOf(record: RulingRecord): ScopeId {
  if (record.manual) return 'manual';
  if (record.superseded) return 'legacy';
  return 'applicable';
}
