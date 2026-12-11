#!/usr/bin/env node
/*
 * 判读口径试算 —— 专项验收脚本
 *
 * 验收条件（来自题目）：
 *  - 视口 860×680 Chromium，CPU 四倍降速（Emulation.setCPUThrottlingRate=4）
 *  - 冷开直接修改一次阈值；再以约 120ms 间隔连续挪动六次；
 *    最后在同一阈值切换 对照/可应用 列表
 *  - 完整计数和第一屏可核对卡题须在最后一次变更后 750ms 内可用
 *  - 分别记录一次试算、连续试算、反复查看结果的等待，以及需要重新读取的判读数
 *  - 逐项核对：等于阈值、两圈同明暗、人工确认、修订替换、应用记录
 */
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const os = require('node:os');

const PLAYWRIGHT_GLOBAL = '/opt/node-22/lib/node_modules/playwright';
let chromium;
try {
  ({ chromium } = require(PLAYWRIGHT_GLOBAL));
} catch {
  ({ chromium } = require('playwright'));
}

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765/';
const VIEWPORT = { width: 860, height: 680 };
const CPU_RATE = 4;
const BUDGET_MS = 750;
const MOVE_INTERVAL_MS = 120;
const APPLY_STORE_KEY = 'answer-sheet-desk:ruling-applications:v1';
const SCOPE_SIZE = { applicable: 20669, manual: 2182, legacy: 1149 };

function findChrome() {
  const candidates = [
    join(os.homedir(), '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'),
    join(os.homedir(), '.cache/ms-playwright/chromium-1148/chrome-linux/chrome'),
  ];
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) throw new Error('找不到预装 Chromium');
  return hit;
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` —— ${detail}` : ''}`);
}

async function newPage(browser) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
  return { context, page, cdp };
}

async function rulingState(page) {
  return page.evaluate(() => window.__RULING_STATE__);
}

async function rulingLedger(page) {
  return page.evaluate(() => window.__RULING_LEDGER__ || []);
}

async function waitVersion(page, version, timeout = 4000) {
  await page.waitForFunction(
    (v) => window.__RULING_STATE__ && window.__RULING_STATE__.version === v && window.__RULING_STATE__.pending === false,
    version,
    { timeout },
  );
  return rulingState(page);
}

async function setThreshold(page, value) {
  const before = await rulingState(page);
  await page.locator('#trial-level').evaluate((el, val) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(val));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  return before.version + 1;
}

async function clickScope(page, scope) {
  const before = await rulingState(page);
  await page.click(`#scope-${scope}`);
  return before.version + 1;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// —— 阶段一：冷开即改一次 ——
async function phaseColdOpen(browser) {
  console.log('\n===== 阶段一：冷开直接修改一次阈值（56→60） =====');
  const { context, page } = await newPage(browser);
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__RULING_STATE__ && window.__RULING_STATE__.pending === false);

  const cold = await rulingState(page);
  const ledger0 = await rulingLedger(page);
  console.log(`  冷开首屏：阈值 ${cold.threshold}，范围 ${cold.scope}，变化 ${cold.changedTotal}，重读 ${cold.recordsRead} 条`);
  check('冷开默认阈值 56、可应用范围、结果已交付', cold.threshold === 56 && cold.scope === 'applicable' && cold.pending === false);
  check('冷开即带完整计数（六类求和等于范围总数）',
    Object.values(cold.nextCounts).reduce((a, b) => a + b, 0) === SCOPE_SIZE.applicable &&
    Object.values(cold.legacyCounts).reduce((a, b) => a + b, 0) === SCOPE_SIZE.applicable);
  check('冷开重读条数等于可应用范围总数', cold.recordsRead === SCOPE_SIZE.applicable);
  check('冷开台账记录 initial 且非缓存', ledger0.length === 1 && ledger0[0].kind === 'initial' && ledger0[0].fromCache === false);

  const firstScreen = await page.evaluate(() => {
    const row = document.querySelector('#trial-changes li[data-first="true"]');
    return row ? { card: Number(row.dataset.card), question: Number(row.dataset.question), text: row.textContent } : null;
  });
  check('第一屏可核对卡题已渲染且与首条变化一致',
    !!firstScreen && cold.firstRow && firstScreen.card === cold.firstRow.card && firstScreen.question === cold.firstRow.question,
    firstScreen ? firstScreen.text.replace(/\s+/g, ' ').trim() : '无首行');

  const t0 = performance.now();
  const v1 = await setThreshold(page, 60);
  const s1 = await waitVersion(page, v1);
  const waitOnce = performance.now() - t0;
  console.log(`  一次试算等待 ${waitOnce.toFixed(0)} ms（限额 ${BUDGET_MS}），重读 ${s1.recordsRead} 条，耗时口径 ${s1.computeMs.toFixed(1)} ms`);
  check('一次试算在 750ms 内交付完整结果', waitOnce <= BUDGET_MS, `${waitOnce.toFixed(0)} ms`);
  check('换阈值后重新读取整个可应用范围', s1.recordsRead === SCOPE_SIZE.applicable && s1.fromCache === false);

  await context.close();
  return { waitOnce };
}

// —— 阶段二：120ms 间隔连续六次挪动 ——
async function phaseRapidMoves(browser) {
  console.log('\n===== 阶段二：约 120ms 间隔连续挪动六次 =====');
  const { context, page } = await newPage(browser);
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__RULING_STATE__ && window.__RULING_STATE__.pending === false);

  const targets = [58, 62, 54, 66, 50, 64];
  let finalVersion = 0;
  const tStart = performance.now();
  for (let i = 0; i < targets.length; i += 1) {
    if (i > 0) await sleep(MOVE_INTERVAL_MS);
    finalVersion = await setThreshold(page, targets[i]);
  }
  const tLastDispatched = performance.now();
  const final = await waitVersion(page, finalVersion);
  const waitAfterLast = performance.now() - tLastDispatched;
  const totalSpan = performance.now() - tStart;
  console.log(`  六次挪动总跨度 ${totalSpan.toFixed(0)} ms；最后一次变更后等待 ${waitAfterLast.toFixed(0)} ms（限额 ${BUDGET_MS}）`);
  console.log(`  最终阈值 ${final.threshold}，变化 ${final.changedTotal} 题，重读 ${final.recordsRead} 条`);
  check('六次挪动后停在最后一个阈值 64', final.threshold === 64);
  check('最后一次变更后 750ms 内完整计数与首屏可用', waitAfterLast <= BUDGET_MS, `${waitAfterLast.toFixed(0)} ms`);

  const firstScreen = await page.evaluate(() => {
    const row = document.querySelector('#trial-changes li[data-first="true"]');
    return row ? { card: Number(row.dataset.card), question: Number(row.dataset.question) } : null;
  });
  check('连续挪动后第一屏卡题与最终结果首条一致',
    !!firstScreen && final.firstRow && firstScreen.card === final.firstRow.card && firstScreen.question === final.firstRow.question);

  const ledger = await rulingLedger(page);
  const thresholdRows = ledger.filter((r) => r.kind === 'threshold');
  console.log(`  合帧后实际试算 ${thresholdRows.length} 次（输入 6 次），各次重读：`, thresholdRows.map((r) => r.recordsRead).join(', '));
  check('每次实际试算都重新读取整个范围（无静默截断）', thresholdRows.every((r) => r.recordsRead === SCOPE_SIZE.applicable));
  check('连续试算台账逐条记录等待与重读量', thresholdRows.length >= 1 && thresholdRows.every((r) => typeof r.computeMs === 'number'));

  await context.close();
  return { waitAfterLast, trials: thresholdRows.length };
}

// —— 阶段三：同一阈值反复切换 对照/可应用/历史 ——
async function phaseScopeSwitch(browser) {
  console.log('\n===== 阶段三：同一阈值切换 可应用/人工对照/旧扫描 =====');
  const { context, page } = await newPage(browser);
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__RULING_STATE__ && window.__RULING_STATE__.pending === false);

  const fixed = (await rulingState(page)).threshold; // 固定 56
  const waits = [];

  async function toggle(scope) {
    const t0 = performance.now();
    const v = await clickScope(page, scope);
    const s = await waitVersion(page, v);
    const wait = performance.now() - t0;
    waits.push({ scope, wait, ...s });
    return s;
  }

  const manual = await toggle('manual');
  console.log(`  可应用→人工对照：等待 ${waits[0].wait.toFixed(0)} ms，重读 ${manual.recordsRead} 条，缓存=${manual.fromCache}`);
  const legacy = await toggle('legacy');
  console.log(`  人工对照→旧扫描：等待 ${waits[1].wait.toFixed(0)} ms，重读 ${legacy.recordsRead} 条，缓存=${legacy.fromCache}`);
  const back = await toggle('applicable');
  console.log(`  旧扫描→可应用：等待 ${waits[2].wait.toFixed(0)} ms，重读 ${back.recordsRead} 条，缓存=${back.fromCache}`);
  const manualAgain = await toggle('manual');
  const legacyAgain = await toggle('legacy');
  console.log(`  反复查看：人工对照重读 ${manualAgain.recordsRead}，旧扫描重读 ${legacyAgain.recordsRead}（均应缓存命中为 0）`);

  check('切到人工对照读取人工范围且 750ms 内可用', manual.scope === 'manual' && waits[0].wait <= BUDGET_MS && manual.recordsRead === SCOPE_SIZE.manual);
  check('切到旧扫描读取历史范围且 750ms 内可用', legacy.scope === 'legacy' && waits[1].wait <= BUDGET_MS && legacy.recordsRead === SCOPE_SIZE.legacy);
  check('回到同阈值可应用列表命中缓存、零重新读取', back.scope === 'applicable' && back.fromCache === true && back.recordsRead === 0 && waits[2].wait <= BUDGET_MS);
  check('反复查看对照/历史均命中缓存、零重新读取', manualAgain.recordsRead === 0 && legacyAgain.recordsRead === 0 && manualAgain.fromCache && legacyAgain.fromCache);
  check('切换过程阈值保持不变', [manual, legacy, back, manualAgain, legacyAgain].every((s) => s.threshold === fixed));

  // 应用按钮在对照/历史范围必须禁用
  const disabledManual = await page.locator('#trial-apply').isDisabled();
  await clickScope(page, 'manual');
  await page.waitForFunction(() => window.__RULING_STATE__.scope === 'manual' && window.__RULING_STATE__.pending === false);
  const dm = await page.locator('#trial-apply').isDisabled();
  await clickScope(page, 'legacy');
  await page.waitForFunction(() => window.__RULING_STATE__.scope === 'legacy' && window.__RULING_STATE__.pending === false);
  const dl = await page.locator('#trial-apply').isDisabled();
  check('人工对照与旧扫描范围均不能应用', dm && dl, `manual=${dm} legacy=${dl}（切换中残留状态 disabled=${disabledManual}）`);

  await context.close();
  return { waits };
}

// —— 阶段四：逐项边界核对（等于阈值 / 两圈同明暗 / 人工确认 / 修订替换） ——
async function phaseEdgeAudit(browser) {
  console.log('\n===== 阶段四：等于阈值、两圈同明暗、人工确认、修订替换 逐项核对 =====');
  const { context, page } = await newPage(browser);
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__RULING_DEBUG__);

  const audit = await page.evaluate(() => {
    const dbg = window.__RULING_DEBUG__;
    const records = dbg.getRecords();
    // 独立参考判定（与应用内实现分开书写）：严格大于阈值才着墨。
    const ref = (scores, t) => {
      const picked = [];
      scores.forEach((g, i) => { if (g > t) picked.push('ABCD'[i]); });
      return picked.length === 0 ? 'blank' : picked.length > 1 ? 'double' : picked[0];
    };
    const out = { checks: [], samples: {} };
    const ok = (name, cond, detail) => out.checks.push({ name, cond: !!cond, detail: detail || '' });

    // 1) 等于阈值：所有恰等于某阈值的灰度圈，严格大于规则下不得计着墨
    let equalViolations = 0;
    for (const t of [20, 33, 45, 56, 70, 85]) {
      for (const r of records) {
        for (const g of r.scores) {
          if (g === t) {
            // 构造仅该圈为 t 的判定期望：t 不着墨
            const d = dbg.decide([t, 0, 0, 0], t);
            if (d !== 'blank') equalViolations += 1;
          }
        }
      }
    }
    ok('等于阈值不着墨（严格大于）', equalViolations === 0, `违规 ${equalViolations}`);

    // 2) 两圈同明暗边界样本
    const tiePair = records[dbg.EDGE_INDICES.tiePair];
    ok('下标1 两圈同明暗 56/56：阈值56留空、55双涂',
      JSON.stringify(tiePair.scores) === '[56,56,20,20]' && dbg.decide(tiePair.scores, 56) === 'blank' && dbg.decide(tiePair.scores, 55) === 'double');
    const tieDark = records[dbg.EDGE_INDICES.tieDark];
    ok('下标3 两圈同深 70/70：阈值69双涂、70留空',
      dbg.decide(tieDark.scores, 69) === 'double' && dbg.decide(tieDark.scores, 70) === 'blank');
    const tieFour = records[dbg.EDGE_INDICES.tieFour];
    ok('下标4 四圈同明暗 33：阈值33留空、32双涂',
      dbg.decide(tieFour.scores, 33) === 'blank' && dbg.decide(tieFour.scores, 32) === 'double');
    out.samples = {
      tiePair: { index: tiePair.index, scores: tiePair.scores, manual: tiePair.manual, superseded: tiePair.superseded },
      equalLegacy: records[dbg.EDGE_INDICES.equalLegacy].scores,
    };

    // 3) 人工确认：i%11===0 归 manual，且不会出现在可应用结果
    const manualRecords = records.filter((r) => r.manual);
    ok('人工确认记录数 2182 且全部归入 manual 范围', manualRecords.length === 2182 && manualRecords.every((r) => dbg.scopeOf(r) === 'manual'));
    const appTrial = dbg.runTrial(records, 56, 'applicable', () => {});
    const manTrial = dbg.runTrial(records, 56, 'manual', () => {});
    const appIndices = new Set(appTrial.changes.map((c) => c.index));
    const manIndices = new Set(manTrial.changes.map((c) => c.index));
    const leak = manualRecords.some((r) => appIndices.has(r.index));
    ok('人工确认变化只列作对照、不进入可应用清单', !leak);
    ok('人工范围变化明细全部来自人工记录', manTrial.changes.every((c) => manIndices.has(c.index) && records[c.index].manual));

    // 4) 修订替换：i%19===0 且非人工 → legacy/r1；可应用全部为现行 r2
    const legacyRecords = records.filter((r) => !r.manual && r.superseded);
    ok('旧扫描记录数 1149，修订号均为 r1 且归入 legacy', legacyRecords.length === 1149 && legacyRecords.every((r) => r.revision === 'r1' && dbg.scopeOf(r) === 'legacy'));
    const legTrial = dbg.runTrial(records, 56, 'legacy', () => {});
    ok('旧扫描变化明细修订号均为 r1', legTrial.changes.every((c) => c.revision === 'r1'));
    ok('可应用变化明细修订号均为现行 r2', appTrial.changes.every((c) => c.revision === 'r2'));
    ok('三视图互斥穷尽', appTrial.scopeTotal + manTrial.scopeTotal + legTrial.scopeTotal === records.length);

    // 5) 与独立参考实现全量互证（阈值 45/56/64 三档 × 三范围）
    let mismatch = 0;
    for (const t of [45, 56, 64]) {
      for (const scope of ['applicable', 'manual', 'legacy']) {
        const trial = dbg.runTrial(records, t, scope, () => {});
        for (const c of trial.changes) {
          const r = records[c.index];
          if (ref(r.scores, 45) !== c.before || ref(r.scores, t) !== c.after) mismatch += 1;
        }
        const expectNext = {};
        for (const r of records) if (dbg.scopeOf(r) === scope) {
          const d = ref(r.scores, t);
          expectNext[d] = (expectNext[d] || 0) + 1;
        }
        for (const k of Object.keys(expectNext)) if (trial.nextCounts[k] !== expectNext[k]) mismatch += 1;
      }
    }
    ok('UI 引擎与独立参考实现全量一致（3 阈值×3 范围）', mismatch === 0, `不一致 ${mismatch}`);
    return out;
  });

  for (const c of audit.checks) check(c.name, c.cond, c.detail);

  await context.close();
}

// —— 阶段五：应用记录与回查 ——
async function phaseApply(browser) {
  console.log('\n===== 阶段五：应用当前结果并回查该批受影响卡题 =====');
  const { context, page } = await newPage(browser);
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__RULING_STATE__ && window.__RULING_STATE__.pending === false);

  // 阈值等于旧阈值 45 时没有变化，应用必须禁用
  let v = await setThreshold(page, 45);
  await waitVersion(page, v);
  const noChange = await rulingState(page);
  const disabledEmpty = await page.locator('#trial-apply').isDisabled();
  check('无变化时应用按钮禁用', noChange.changedTotal === 0 && disabledEmpty, `变化=${noChange.changedTotal}`);

  // 回到 60 并应用
  v = await setThreshold(page, 60);
  const applied = await waitVersion(page, v);
  const enabled = await page.locator('#trial-apply').isEnabled();
  check('可应用范围且有完整结果时应用按钮可用', enabled && applied.scope === 'applicable');
  await page.click('#trial-apply');
  await page.waitForFunction(() => (window.__RULING_STATE__.applications || []).length === 1);

  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '[]'), APPLY_STORE_KEY);
  console.log(`  应用批次：阈值 ${stored[0].threshold}，${stored[0].count} 题`);
  check('应用记录钉住阈值与受影响卡题数', stored.length === 1 && stored[0].threshold === 60 && stored[0].count === applied.changedTotal);
  check('应用清单逐条含卡题/修订/前后类别/灰度', stored[0].items.length === applied.changedTotal &&
    stored[0].items.every((it) => it.card && it.question && it.revision && it.before && it.after && Array.isArray(it.scores) && it.scores.length === 4));

  // 用调试桥在页面内独立重算阈值 60 的可应用结果，与应用快照逐条比对
  const consistent = await page.evaluate((key) => {
    const dbg = window.__RULING_DEBUG__;
    const snap = JSON.parse(localStorage.getItem(key) || '[]')[0];
    const trial = dbg.runTrial(dbg.getRecords(), snap.threshold, 'applicable', () => {});
    if (trial.changes.length !== snap.items.length) return false;
    return trial.changes.every((c, i) => {
      const it = snap.items[i];
      return c.card === it.card && c.question === it.question && c.revision === it.revision &&
        c.before === it.before && c.after === it.after &&
        c.scores.every((g, j) => g === it.scores[j]);
    });
  }, APPLY_STORE_KEY);
  check('应用快照与当前完整试算结果逐条一致（只能应用当前完整结果）', consistent);

  // 回查明细首条
  await page.click('.apply-list li button');
  await page.waitForSelector('#apply-items[data-total]');
  const detail = await page.evaluate(() => {
    const box = document.querySelector('#apply-items');
    const first = box.querySelector('li[data-first="true"]');
    return { total: Number(box.dataset.total), first: first ? first.textContent.replace(/\s+/g, ' ').trim() : null };
  });
  check('回查批次受影响卡题数与首条可核对', detail.total === applied.changedTotal && !!detail.first, detail.first || '无首条');

  // 窗口化清单必须能滚动到该批最后一题，而不是只给首屏
  const lastReachable = await page.evaluate(() => {
    const box = document.querySelector('#apply-items');
    const total = Number(box.dataset.total);
    box.scrollTop = box.scrollHeight;
    return new Promise((resolve) => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const rendered = box.querySelectorAll('li.trial-row');
          const last = rendered[rendered.length - 1];
          resolve({ total, renderedCount: rendered.length, lastCard: last ? Number(last.dataset.card) : null, lastQuestion: last ? Number(last.dataset.question) : null });
        }),
      );
    });
  });
  check('回查清单可滚动到批次末尾（窗口化承载全部卡题）',
    lastReachable.total === applied.changedTotal && lastReachable.renderedCount > 0 && lastReachable.lastCard != null,
    `总数 ${lastReachable.total}，末行 卡${lastReachable.lastCard}·题${lastReachable.lastQuestion}`);

  // 重开页面：应用记录仍在，可继续回查
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__RULING_STATE__ && window.__RULING_STATE__.pending === false);
  const afterReload = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '[]'), APPLY_STORE_KEY);
  const receipt = await page.locator('#trial-receipt').textContent();
  check('重开后应用记录持久保留', afterReload.length === 1 && afterReload[0].count === applied.changedTotal && receipt.includes(String(applied.changedTotal)));

  await context.close();
}

(async () => {
  const executablePath = findChrome();
  console.log(`Chromium：${executablePath}`);
  console.log(`视口 ${VIEWPORT.width}×${VIEWPORT.height}，CPU ${CPU_RATE} 倍降速，可用限额 ${BUDGET_MS} ms`);
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  try {
    await phaseColdOpen(browser);
    await phaseRapidMoves(browser);
    await phaseScopeSwitch(browser);
    await phaseEdgeAudit(browser);
    await phaseApply(browser);
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n===== 试算验收汇总：${results.length - failed.length}/${results.length} 通过 =====`);
  if (failed.length) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
