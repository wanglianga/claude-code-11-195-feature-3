// 口径应用记录：点击“应用当前结果”时，钉住本批实际受影响的卡题清单。
// 仅可应用范围（未签字、现行扫描）允许应用；人工确认与旧扫描历史不能应用。
// 持久化到 localStorage，重开页面仍可回查每一批的阈值与受影响卡题。

import type { ChangeRow } from './engine';

export interface ApplicationRecord {
  id: string;
  appliedAt: number;
  /** 应用时的新阈值（旧阈值固定 45）。 */
  threshold: number;
  /** 本批受影响卡题数。 */
  count: number;
  /** 应用瞬间的“从哪类→哪类”计数快照。 */
  transitionCounts: Record<string, number>;
  /** 完整受影响卡题（紧凑元组存储，控制 localStorage 体积）。 */
  items: Array<{
    card: number;
    question: number;
    revision: 'r1' | 'r2';
    before: ChangeRow['before'];
    after: ChangeRow['after'];
    scores: ChangeRow['scores'];
    edge: ChangeRow['edge'];
  }>;
}

const STORE_KEY = 'answer-sheet-desk:ruling-applications:v1';

export function loadApplications(): ApplicationRecord[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ApplicationRecord[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r) => r && typeof r.threshold === 'number' && Array.isArray(r.items));
  } catch {
    return [];
  }
}

export function saveApplications(list: ApplicationRecord[]): void {
  localStorage.setItem(STORE_KEY, JSON.stringify(list));
}

let counter = 0;

/** 把当前完整试算结果固化成一批应用记录。 */
export function buildApplication(
  threshold: number,
  changes: readonly ChangeRow[],
  transitionCounts: Record<string, number>,
  now: number,
): ApplicationRecord {
  counter += 1;
  return {
    id: `apply-${now.toString(36)}-${counter}`,
    appliedAt: now,
    threshold,
    count: changes.length,
    transitionCounts: { ...transitionCounts },
    items: changes.map((row) => ({
      card: row.card,
      question: row.question,
      revision: row.revision,
      before: row.before,
      after: row.after,
      scores: row.scores,
      edge: row.edge,
    })),
  };
}
