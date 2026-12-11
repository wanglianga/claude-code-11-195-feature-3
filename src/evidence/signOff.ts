// 签认记录持久化：保存时钉住卡号、扫描修订、题号、判定四要素。
// 重开页面按最近一次签认恢复到保存时的纸面。

export type Verdict = 'A' | 'B' | 'C' | 'D' | 'double' | 'blank';

export const VERDICT_LABEL: Record<Verdict, string> = {
  A: '单选 A',
  B: '单选 B',
  C: '单选 C',
  D: '单选 D',
  double: '双涂',
  blank: '留空',
};

export const VERDICT_ORDER: Verdict[] = ['A', 'B', 'C', 'D', 'double', 'blank'];

export interface SignOff {
  card: string;
  revision: string;
  question: number;
  verdict: Verdict;
  savedAt: number;
}

const STORE_KEY = 'answer-sheet-desk:signoffs:v1';

export function loadSignOffs(): SignOff[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SignOff[];
    return Array.isArray(parsed) ? parsed.filter((s) => s && s.card && s.revision && s.question && s.verdict) : [];
  } catch {
    return [];
  }
}

/** 同一纸面（卡号+修订+题号）只保留最新判定，历史按保存时间排列。 */
export function upsertSignOff(list: SignOff[], next: Omit<SignOff, 'savedAt'>): SignOff[] {
  const kept = list.filter(
    (s) => !(s.card === next.card && s.revision === next.revision && s.question === next.question),
  );
  return [...kept, { ...next, savedAt: Date.now() }];
}

export function saveSignOffs(list: SignOff[]): void {
  localStorage.setItem(STORE_KEY, JSON.stringify(list));
}
