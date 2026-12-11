// 样本清单：卡号、扫描修订与扫描机疑点单。
// 疑点只记录扫描机拿不准的现象，不记录“正确答案”——判定由阅卷员看图后给出。

export type CardId = 'A' | 'B';
export type RevisionId = 'r1' | 'r2';
export type DoubtKind = 'light' | 'double' | 'blank';

export interface RevisionInfo {
  id: RevisionId;
  label: string;
}

export interface CardInfo {
  id: CardId;
  label: string;
  revisions: RevisionInfo[];
}

export const CARDS: CardInfo[] = [
  {
    id: 'A',
    label: '甲卡 A',
    revisions: [
      { id: 'r1', label: '扫描修订 r1' },
      { id: 'r2', label: '扫描修订 r2' },
    ],
  },
  {
    id: 'B',
    label: '乙卡 B',
    revisions: [{ id: 'r1', label: '扫描修订 r1' }],
  },
];

export interface DoubtEntry {
  card: CardId;
  revision: RevisionId;
  question: number;
  kind: DoubtKind;
  note: string;
}

export const DOUBT_KIND_LABEL: Record<DoubtKind, string> = {
  light: '浅涂',
  double: '双涂',
  blank: '空白',
};

// 与样本真值对应的疑点单：
// - A/r1 第 1 题 B 位为浅涂，扫描机无法确定；
// - B/r1 第 1 题 A、C 两位均为深涂，形成双涂；
// - 两卡的第 4、8、12、16 题整题空白，列入留空核验。
export const DOUBT_LIST: DoubtEntry[] = [
  { card: 'A', revision: 'r1', question: 1, kind: 'light', note: 'B 位浅色涂点，明暗阈值无法判定' },
  { card: 'B', revision: 'r1', question: 1, kind: 'double', note: 'A、C 两位同时深涂' },
  ...([4, 8, 12, 16] as const).flatMap((question) => [
    { card: 'A' as CardId, revision: 'r1' as RevisionId, question, kind: 'blank' as DoubtKind, note: '四位均未检出有效涂点' },
    { card: 'B' as CardId, revision: 'r1' as RevisionId, question, kind: 'blank' as DoubtKind, note: '四位均未检出有效涂点' },
  ]),
];

export function revisionsOf(card: CardId): RevisionInfo[] {
  return CARDS.find((c) => c.id === card)?.revisions ?? [];
}
