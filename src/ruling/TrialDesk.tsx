// 判读口径试算台：
// - 滑杆调整新阈值，旧阈值 45 固定为对照基线；
// - 三个互斥查看范围：可应用 / 人工确认对照 / 旧扫描历史，后两者只看不能应用；
// - 完整分类计数（新旧口径各自的单选 A-D、双涂、留空）+ 变化分类（从哪类→哪类）；
// - 卡题清单窗口化渲染，保证首屏在最后一次变更后很快可核对；
// - “应用当前结果”只在可应用范围且结果完整交付时可用，应用后可回查该批卡题。

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  EDGE_INDICES,
  LEGACY_THRESHOLD,
  THRESHOLD_MAX,
  THRESHOLD_MIN,
  type ScopeId,
} from './sample';
import {
  DECISION_LABEL,
  DECISION_ORDER,
  SCOPE_LABEL,
  type ChangeRow,
  type Decision,
  type TrialResult,
} from './engine';
import { getRulingLedger, totalRecordsRead } from './ledger';
import { buildApplication, loadApplications, saveApplications, type ApplicationRecord } from './applyStore';
import { useTrialEngine } from './useTrial';

const ROW_HEIGHT = 30;
const DEFAULT_LIST_HEIGHT = 240;
const OVERSCAN = 5;

const SCOPES: ScopeId[] = ['applicable', 'manual', 'legacy'];

const EDGE_LABEL: Record<NonNullable<ChangeRow['edge']>, string> = {
  'tie-pair': '两圈同明暗',
  'equal-legacy': '等于旧阈值',
  'tie-dark': '两圈同深',
  'tie-four': '四圈同明暗',
};

function decisionText(d: Decision): string {
  return DECISION_LABEL[d];
}

/** 按固定的类别顺序展开“从哪类→哪类”计数，避免对象键顺序漂移。 */
function orderedTransitions(counts: Record<string, number>): Array<{ key: string; count: number }> {
  const rows: Array<{ key: string; count: number }> = [];
  for (const before of DECISION_ORDER) {
    for (const after of DECISION_ORDER) {
      if (before === after) continue;
      const key = `${before}→${after}`;
      if (counts[key]) rows.push({ key, count: counts[key] });
    }
  }
  return rows;
}

function ChangeList({ rows, listId, height = DEFAULT_LIST_HEIGHT }: { rows: readonly ChangeRow[]; listId: string; height?: number }) {
  const [scrollTop, setScrollTop] = useState(0);
  const containerRef = useRef<HTMLOListElement>(null);

  // 结果换批（清单内容整体替换）时回到顶部，保证第一屏可核对。
  useEffect(() => {
    setScrollTop(0);
    if (containerRef.current) containerRef.current.scrollTop = 0;
  }, [rows]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(height / ROW_HEIGHT) + OVERSCAN * 2;
  const end = Math.min(rows.length, start + visibleCount);
  const slice = rows.slice(start, end);

  return (
    <ol
      ref={containerRef}
      id={listId}
      className="trial-list"
      style={{ height }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      data-total={rows.length}
    >
      <li aria-hidden style={{ height: start * ROW_HEIGHT, listStyle: 'none' }} />
      {slice.map((row) => (
        <li
          key={row.index}
          className="trial-row"
          style={{ height: ROW_HEIGHT }}
          data-index={row.index}
          data-card={row.card}
          data-question={row.question}
          {...(row.index === rows[0]?.index ? { 'data-first': 'true' } : {})}
        >
          <span className="cell-card">卡 {row.card} · 题 {row.question}</span>
          <span className="cell-rev">{row.revision}</span>
          <span className="cell-change">
            {decisionText(row.before)}→{decisionText(row.after)}
          </span>
          <span className="cell-scores">[{row.scores.join(', ')}]</span>
          {row.edge && <span className="cell-edge">{EDGE_LABEL[row.edge]}</span>}
        </li>
      ))}
      <li aria-hidden style={{ height: Math.max(0, rows.length - end) * ROW_HEIGHT, listStyle: 'none' }} />
      {rows.length === 0 && <li className="trial-empty">本范围在该阈值下没有判读类别变化</li>}
    </ol>
  );
}

function CountsTable({ result }: { result: TrialResult }) {
  return (
    <table className="trial-counts" id="trial-counts">
      <thead>
        <tr>
          <th>口径</th>
          {DECISION_ORDER.map((d) => (
            <th key={d}>{decisionText(d)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr data-row="legacy">
          <td>旧阈值 {LEGACY_THRESHOLD}</td>
          {DECISION_ORDER.map((d) => (
            <td key={d} data-decision={d}>
              {result.legacyCounts[d]}
            </td>
          ))}
        </tr>
        <tr data-row="next">
          <td>新阈值 {result.threshold}</td>
          {DECISION_ORDER.map((d) => (
            <td key={d} data-decision={d}>
              {result.nextCounts[d]}
            </td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

export function TrialDesk() {
  const { state, setThreshold, setScope } = useTrialEngine();
  const { result, threshold, scope, version, pending } = state;
  const [applications, setApplicationsState] = useState<ApplicationRecord[]>(() => loadApplications());
  const [openApplyId, setOpenApplyId] = useState<string | null>(null);

  const transitions = useMemo(() => orderedTransitions(result.transitionCounts), [result]);
  const ledger = getRulingLedger();
  const openApplication = applications.find((a) => a.id === openApplyId) ?? null;

  // 应用批次明细映射为窗口化清单行，useMemo 稳定引用，避免滚动位置被重置效应拉回顶部。
  const applyRows = useMemo<ChangeRow[]>(
    () =>
      openApplication
        ? openApplication.items.map((it, i) => ({
            index: i,
            card: it.card,
            question: it.question,
            revision: it.revision,
            scope: 'applicable',
            edge: it.edge,
            before: it.before,
            after: it.after,
            scores: it.scores,
          }))
        : [],
    [openApplication],
  );

  // 暴露给自动化验收的完整状态口径（随每次交付刷新）。
  useEffect(() => {
    const w = window as unknown as { __RULING_STATE__?: Record<string, unknown> };
    w.__RULING_STATE__ = {
      threshold,
      scope,
      version,
      pending,
      scopeTotal: result.scopeTotal,
      changedTotal: result.changedTotal,
      recordsRead: result.recordsRead,
      fromCache: result.fromCache,
      computeMs: result.elapsedMs,
      legacyCounts: result.legacyCounts,
      nextCounts: result.nextCounts,
      transitionCounts: result.transitionCounts,
      firstRow: result.changes[0]
        ? {
            index: result.changes[0].index,
            card: result.changes[0].card,
            question: result.changes[0].question,
            before: result.changes[0].before,
            after: result.changes[0].after,
            revision: result.changes[0].revision,
          }
        : null,
      totalRecordsRead: totalRecordsRead(),
      applications: applications.map((a) => ({ id: a.id, threshold: a.threshold, count: a.count })),
    };
  });

  const canApply = scope === 'applicable' && !pending && result.changedTotal > 0 && result.threshold === threshold;

  function handleApply(): void {
    if (!canApply) return; // 双保险：在途或非可应用范围一律拒绝
    const record = buildApplication(threshold, result.changes, result.transitionCounts, Date.now());
    const next = [...applications, record];
    setApplicationsState(next);
    saveApplications(next);
    setOpenApplyId(record.id);
  }

  const scopeNotice =
    scope === 'applicable'
      ? '待核记录均为未签字且现行扫描，应用数量以本范围变化数为准'
      : scope === 'manual'
        ? '人工确认记录只列作对照，不能算入本次可应用数量，也不能应用'
        : '旧扫描已被新扫描替代，仅作历史单独查看，不能算入本次可应用数量，也不能应用';

  return (
    <section className="panel ruling-panel" id="trial-panel" data-version={version} data-pending={pending ? '1' : '0'}>
      <header className="ruling-head">
        <h2>判读口径试算</h2>
        <p className="sub">
          24000 条机器判读 · 旧阈值固定 {LEGACY_THRESHOLD} · 调整新阈值预演新旧口径差异，确认后再正式应用
        </p>
      </header>

      <div className="ruling-controls">
        <label className="threshold-label">
          新阈值
          <input
            id="trial-level"
            type="range"
            min={THRESHOLD_MIN}
            max={THRESHOLD_MAX}
            step={1}
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
          />
          <output id="trial-level-value" data-value={threshold}>
            {threshold}
          </output>
        </label>
        <span className="legacy-mark">旧口径 {LEGACY_THRESHOLD}（对照基线，固定）</span>
        <div className="scope-switch" role="group" aria-label="查看范围切换">
          {SCOPES.map((s) => (
            <button
              key={s}
              type="button"
              id={`scope-${s}`}
              className={s === scope ? 'scope-active' : ''}
              aria-pressed={s === scope}
              onClick={() => setScope(s)}
            >
              {SCOPE_LABEL[s]}
            </button>
          ))}
        </div>
        <button id="trial-apply" type="button" disabled={!canApply} onClick={handleApply}>
          应用当前结果
        </button>
      </div>

      <p id="trial-status" className="ruling-status" aria-live="polite" data-scope={scope}>
        阈值 {threshold} · {SCOPE_LABEL[scope]} · {pending ? '正在试算…' : '结果已交付'}
        {result.fromCache ? ' · 命中缓存（未重新读取判读）' : ` · 本次重新读取 ${result.recordsRead} 条`}
      </p>
      <p className="scope-notice">{scopeNotice}</p>

      <div className="ruling-summary">
        <CountsTable result={result} />
        <div className="transition-box">
          <h3>从哪类变成哪类</h3>
          {transitions.length === 0 ? (
            <p className="empty">无类别变化</p>
          ) : (
            <ul id="trial-transitions">
              {transitions.map((t) => (
                <li key={t.key} data-key={t.key}>
                  <span className="trans-key">{t.key}</span>
                  <span className="trans-count">{t.count} 题</span>
                </li>
              ))}
            </ul>
          )}
          <p className="scope-total">
            本范围 {result.scopeTotal} 条 · 变化 <b id="trial-changed-total">{result.changedTotal}</b> 题
            {scope === 'applicable' && <> · 可应用数量即该变化数</>}
          </p>
        </div>
      </div>

      <h3 className="list-title">涉及的卡题（首屏可核对，滚动查看全部）</h3>
      <ChangeList rows={result.changes} listId="trial-changes" />

      <div className="ruling-bottom">
        <section className="apply-box" aria-label="应用记录">
          <h3>应用记录（应用后可回查该批实际受影响卡题）</h3>
          <output id="trial-receipt" className="trial-receipt">
            {applications.length === 0
              ? '尚未应用任何口径'
              : `最近一批：阈值 ${applications[applications.length - 1].threshold} · ${applications[applications.length - 1].count} 题`}
          </output>
          {applications.length === 0 ? (
            <p className="empty">无应用批次</p>
          ) : (
            <ul className="apply-list">
              {applications
                .slice()
                .reverse()
                .map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      className={openApplyId === a.id ? 'scope-active' : ''}
                      onClick={() => setOpenApplyId(a.id)}
                    >
                      批次 {a.id} · 阈值 {a.threshold} · {a.count} 题
                    </button>
                  </li>
                ))}
            </ul>
          )}
          {openApplication && (
            <div className="apply-detail" data-apply-id={openApplication.id}>
              <h4>
                回查：阈值 {openApplication.threshold} 实际受影响 {openApplication.count} 题
              </h4>
              <ChangeList rows={applyRows} listId="apply-items" height={150} />
            </div>
          )}
        </section>

        <section className="ledger-box" aria-label="试算性能台账">
          <h3>试算等待与重新读取台账</h3>
          <p className="scope-total">
            累计重新读取判读 <b>{totalRecordsRead()}</b> 条（缓存命中计 0）
          </p>
          <table className="ledger-table">
            <thead>
              <tr>
                <th>#</th>
                <th>触发</th>
                <th>阈值</th>
                <th>范围</th>
                <th>耗时 ms</th>
                <th>重读条数</th>
              </tr>
            </thead>
            <tbody>
              {ledger
                .slice()
                .reverse()
                .slice(0, 12)
                .map((row) => (
                  <tr key={row.seq} data-seq={row.seq} data-cache={row.fromCache ? '1' : '0'}>
                    <td>{row.seq}</td>
                    <td>{row.kind === 'initial' ? '冷开试算' : row.kind === 'threshold' ? '换阈值' : '切范围'}</td>
                    <td>{row.threshold}</td>
                    <td>{row.scope}</td>
                    <td>{row.computeMs.toFixed(1)}</td>
                    <td>{row.recordsRead}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          <p className="scope-total">边界样本定位：下标 {EDGE_INDICES.tiePair}（两圈同明暗 56/56）、{EDGE_INDICES.equalLegacy}（等于旧阈值 45）、{EDGE_INDICES.tieDark}（两圈同深 70/70）、{EDGE_INDICES.tieFour}（四圈同明暗 33）</p>
        </section>
      </div>
    </section>
  );
}
