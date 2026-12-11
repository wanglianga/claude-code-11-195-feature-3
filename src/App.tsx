import { useMemo, useState } from 'react';
import { PaperCanvas } from './components/PaperCanvas';
import {
  CARDS,
  DOUBT_KIND_LABEL,
  DOUBT_LIST,
  type CardId,
  type RevisionId,
  revisionsOf,
} from './evidence/manifest';
import {
  type SignOff,
  type Verdict,
  VERDICT_LABEL,
  VERDICT_ORDER,
  loadSignOffs,
  saveSignOffs,
  upsertSignOff,
} from './evidence/signOff';
import { networkBytesReceived } from './evidence/stripStore';
import { QUESTION_COUNT, bandsForQuestion } from './evidence/geometry';
import { usePaperView } from './evidence/usePaperView';
import { TrialDesk } from './ruling/TrialDesk';

interface DeskSelection {
  card: CardId;
  revision: RevisionId;
  question: number;
}

function initialSelection(): DeskSelection {
  const saved = loadSignOffs().slice(-1)[0];
  if (saved && CARDS.some((c) => c.id === saved.card) && revisionsOf(saved.card as CardId).some((r) => r.id === saved.revision)) {
    return { card: saved.card as CardId, revision: saved.revision as RevisionId, question: saved.question };
  }
  return { card: 'A', revision: 'r1', question: 1 };
}

export function App() {
  const [selection, setSelection] = useState<DeskSelection>(initialSelection);
  const [verdict, setVerdict] = useState<Verdict | ''>('');
  const [signOffs, setSignOffsState] = useState<SignOff[]>(() => loadSignOffs());

  const paper = usePaperView(selection);
  const ready = paper.status === 'ready';

  const targetKey = `${selection.card}/${selection.revision}/q${selection.question}`;
  const currentSignOff = signOffs.find(
    (s) => s.card === selection.card && s.revision === selection.revision && s.question === selection.question,
  );

  const doubtsForTarget = useMemo(
    () => DOUBT_LIST.filter((d) => d.card === selection.card && d.revision === selection.revision && d.question === selection.question),
    [selection],
  );

  function update(patch: Partial<DeskSelection>): void {
    setSelection((prev) => {
      const next = { ...prev, ...patch };
      // 卡号变化后该卡没有当前修订时，落回该卡的第一版修订。
      if (!revisionsOf(next.card).some((r) => r.id === next.revision)) {
        next.revision = revisionsOf(next.card)[0].id;
      }
      next.question = Math.min(QUESTION_COUNT, Math.max(1, next.question));
      return next;
    });
    setVerdict('');
  }

  function openSignOff(s: SignOff): void {
    update({ card: s.card as CardId, revision: s.revision as RevisionId, question: s.question });
  }

  function handleSave(): void {
    if (!ready || !verdict) return; // 证据未齐备时禁止借旧纸面确认
    const next = upsertSignOff(signOffs, {
      card: selection.card,
      revision: selection.revision,
      question: selection.question,
      verdict,
    });
    setSignOffsState(next);
    saveSignOffs(next);
    setVerdict('');
  }

  const usedBands = bandsForQuestion(selection.question).map((b) => `带${b}`).join('、');
  const networkBytes = networkBytesReceived();

  return (
    <main className="desk">
      <header className="desk-head">
        <h1>答题卡疑点复核台</h1>
        <p className="sub">从疑点单进入题目，核对四条扫描带拼成的原始纸面后再改判</p>
      </header>

      <TrialDesk />

      <section className="panel controls" aria-label="纸面选择">
        <label>
          卡号
          <select
            id="card"
            value={selection.card}
            onChange={(e) => update({ card: e.target.value as CardId })}
          >
            {CARDS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          扫描修订
          <select
            id="revision"
            value={selection.revision}
            onChange={(e) => update({ revision: e.target.value as RevisionId })}
          >
            {revisionsOf(selection.card).map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          题号
          <select
            id="question"
            value={selection.question}
            onChange={(e) => update({ question: Number(e.target.value) })}
          >
            {Array.from({ length: QUESTION_COUNT }, (_, i) => i + 1).map((q) => (
              <option key={q} value={q}>
                第 {q} 题{q === 5 || q === 9 || q === 13 ? '（跨接边）' : ''}
              </option>
            ))}
          </select>
        </label>
        <span className="band-hint">本题证据来源：{usedBands}</span>
      </section>

      <section className="panel">
        <p className="status-line" id="status" data-status={paper.status} aria-live="polite">
          {paper.status === 'ready'
            ? `纸面已就绪：${targetKey}（请求序号 ${paper.requestId}）`
            : paper.status === 'error'
              ? paper.message
              : `正在调取 ${targetKey}，旧纸面已锁定，不能据此确认`}
        </p>
        <PaperCanvas view={paper.view} status={paper.status} />
        {doubtsForTarget.length > 0 && (
          <ul className="doubt-flags">
            {doubtsForTarget.map((d) => (
              <li key={d.kind} className={`flag flag-${d.kind}`}>
                扫描机疑点：{DOUBT_KIND_LABEL[d.kind]} — {d.note}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel decision" aria-label="改判">
        <label>
          阅卷员改判
          <select
            id="verdict"
            value={verdict}
            disabled={!ready}
            onChange={(e) => setVerdict(e.target.value as Verdict)}
          >
            <option value="">选择结论</option>
            {VERDICT_ORDER.map((v) => (
              <option key={v} value={v}>
                {VERDICT_LABEL[v]}
              </option>
            ))}
          </select>
        </label>
        <button id="save" type="button" disabled={!ready || !verdict} onClick={handleSave}>
          保存判定
        </button>
        {currentSignOff && (
          <span className="existing-verdict">
            本题已签认：{VERDICT_LABEL[currentSignOff.verdict]}（再次保存将覆盖）
          </span>
        )}
        <span className="ledger" data-testid="network-bytes">
          本轮累计实收答题卡图像 {networkBytes} 字节（{(networkBytes / 1024).toFixed(1)} KiB）
        </span>
      </section>

      <div className="panels-row">
        <section className="panel doubt-list" aria-label="疑点单">
          <h2>疑点单</h2>
          <ul>
            {DOUBT_LIST.map((d) => {
              const active =
                d.card === selection.card && d.revision === selection.revision && d.question === selection.question;
              return (
                <li key={`${d.card}-${d.revision}-${d.question}`}>
                  <button
                    type="button"
                    className={active ? 'doubt-active' : ''}
                    onClick={() => update({ card: d.card, revision: d.revision, question: d.question })}
                  >
                    <b>
                      {d.card} 卡 · {d.revision} · 第 {d.question} 题
                    </b>
                    <span className={`tag tag-${d.kind}`}>{DOUBT_KIND_LABEL[d.kind]}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="panel history" aria-label="签认记录">
          <h2>签认记录（重开可回到保存时的纸面）</h2>
          {signOffs.length === 0 ? (
            <p className="empty">尚无签认</p>
          ) : (
            <ul>
              {signOffs
                .slice()
                .reverse()
                .map((s) => (
                  <li key={`${s.card}-${s.revision}-${s.question}`}>
                    <button type="button" onClick={() => openSignOff(s)}>
                      {s.card} 卡 · {s.revision} · 第 {s.question} 题 · {VERDICT_LABEL[s.verdict]}
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
