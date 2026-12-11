// 口径试算台账：记录每一次试算/查看的等待与“需要重新读取的判读数”。
// 与证据条带台账一样挂到 window 上，供自动化验收与界面“性能口径”面板核对。

export interface RulingLedgerRow {
  /** 单调序号。 */
  seq: number;
  /** 触发来源：初始试算 / 换阈值 / 切换查看范围。 */
  kind: 'initial' | 'threshold' | 'scope-switch';
  at: number;
  threshold: number;
  scope: string;
  /** 本次实际重新读取并参与判定的判读条数；缓存命中为 0。 */
  recordsRead: number;
  /** 是否命中同阈值缓存（未重新扫描）。 */
  fromCache: boolean;
  /** 试算本体耗时（ms），不含 React 渲染。 */
  computeMs: number;
}

const ledger: RulingLedgerRow[] = [];
let seq = 0;

export function recordTrial(row: Omit<RulingLedgerRow, 'seq' | 'at'>): RulingLedgerRow {
  const full: RulingLedgerRow = { ...row, seq: (seq += 1), at: performance.now() };
  ledger.push(full);
  const w = window as unknown as { __RULING_LEDGER__?: RulingLedgerRow[] };
  w.__RULING_LEDGER__ = ledger;
  return full;
}

export function getRulingLedger(): readonly RulingLedgerRow[] {
  return ledger;
}

/** 累计重新读取的判读数（缓存命中不计）。 */
export function totalRecordsRead(): number {
  return ledger.reduce((sum, row) => sum + row.recordsRead, 0);
}
