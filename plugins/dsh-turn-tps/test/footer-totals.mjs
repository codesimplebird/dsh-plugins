// Headless test for the durable whole-session "任务总用时" figure (turn-tps v0.5.0).
//
// v0.4.x summed `turns[].wall` from the *windowed* stats view, so opening a
// long conversation showed only the loaded page (e.g. 1h16m for a 101-turn
// session whose durable totals are 2h51m) and the figure changed whenever
// history paged in. v0.5.0 reads the durable `sessionStats` projection
// (`llmMs + toolMs`) and keeps the windowed sum only as a fallback.
//
// This page drives the same test seam the footer page uses:
//   setSession / setTurns (windowed, seconds) / setTotals (durable, ms) /
//   syncTaskTime / getBaseline
//
// Writes %TEMP%\tps-footer-totals.html; run:
//   node plugins/dsh-turn-tps/test/footer-totals.mjs
//   chrome --headless=new --dump-dom --virtual-time-budget=3000 file:///...
import { readFileSync, writeFileSync } from 'node:fs';

const PLUGIN = new URL('../src/client.js', import.meta.url);
const bundle = readFileSync(PLUGIN, 'utf8');

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>pending</title>
<style>
  :root { --dsh-content-font-size-secondary: 14px; --dsh-content-font-delta: 0px; --dsw-alias-label-tertiary: #8a8d93; }
  body { margin: 8px; font-family: sans-serif; font-size: 14px; }
  #message { display: flex; flex-direction: column; }
  .TurnTailNodeView_root { display: flex; flex-direction: column; gap: 16px; width: 640px; }
  .TurnTailNodeView_tail { height: 20px; }
  .MessageIconActions_actions { display: flex; align-items: center; gap: 8px; height: 28px; margin-top: 4px; margin-left: -6px; }
  .MessageIconActions_endInfo { display: inline-flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-tertiary); }
  .MessageIconActions_timeEnd { font-size: 13px; line-height: 24px; white-space: nowrap; }
  .TurnUsagePanel_root { display: inline-flex; }
  .TurnUsagePanel_trigger { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 6px 8px; border: 0; background: transparent; color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 24px; }
</style>
</head>
<body>
<div id="message">
  <div class="TurnTailNodeView_root" data-turn-tail="1" data-actions-reveal="always">
    <div class="TurnTailNodeView_tail">工具调用摘要</div>
    <div id="actions" class="MessageIconActions_actions" data-clock="end">
      <button type="button" aria-label="复制">复制</button>
      <span class="MessageIconActions_endInfo">
        <span class="TurnUsagePanel_root">
          <button type="button" class="TurnUsagePanel_trigger" aria-haspopup="dialog">
            <span>用量 1.4M tok</span>
          </button>
        </span>
        <span class="MessageIconActions_timeEnd" id="clock">15:05</span>
      </span>
    </div>
  </div>
</div>
<pre id="out">PENDING</pre>
<script>
  window.__DTT_TEST__ = {};
  window.__ModuleLoader__ = { load(registration) { window.__REG = registration; } };
  window.requestAnimationFrame = function (fn) { fn(); return 0; };
</script>
<script>
${bundle}
</script>
<script>
(async () => {
  const results = {};
  const PREFIX = 'dsh-turn-tps:task-baseline:';
  const SESSION = 'footer-totals-session';
  const tick = () => new Promise((r) => setTimeout(r, 10));
  const taskNode = () => document.querySelector('[data-dtt-task-time]');
  const taskText = () => (taskNode() ? (taskNode().querySelector('.dtt-task-text')?.textContent ?? null) : null);
  const taskDetail = () => (taskNode() ? (taskNode().querySelector('.dtt-task-text')?.getAttribute('title') ?? null) : null);
  const taskButton = () => (taskNode() ? taskNode().querySelector('.dtt-task-reset') : null);
  const click = () => { const b = taskButton(); if (b) b.click(); };
  const store = () => { try { return JSON.parse(window.localStorage.getItem(PREFIX + SESSION)); } catch (e) { return undefined; } };
  const api = window.__DTT_TEST__;
  const MIN = 60000;
  try {
    const noop = () => {};
    const React = { createElement: () => null, useState: (v) => [v, noop], useEffect: noop, useCallback: (f) => f, useLayoutEffect: noop, useRef: () => ({ current: null }), useMemo: (f) => f() };
    const requireStub = (name) => {
      if (name === 'react') return React;
      if (name === 'react-dom') return { createPortal: (n) => n };
      throw new Error('unexpected require ' + name);
    };
    const ctx = {
      locale: { register: () => noop },
      slots: { inject: () => {}, register: () => ({}) },
      effect: (fn) => { try { fn(); } catch (e) {} return noop; },
    };
    const exportsObj = window.__REG.factory(requireStub);
    exportsObj.apply(ctx);
    window.localStorage.clear();
    api.setSession(SESSION);

    // 1) Windowed fallback still works: 3 turns × 60 s = 3 min.
    api.setTurns([60, 60, 60]);
    await tick();
    results.fallbackWindowed = taskText() === '任务总用时 3 分 0 秒';

    // 2) Durable totals win over the windowed sum: 101 turns, 2h51m.
    api.setTotals({ llmMs: 120 * MIN, toolMs: 51 * MIN, turns: 101, steps: 377 });
    await tick();
    results.durableTotal = taskText() === '任务总用时 2 小时 51 分';

    // 3) Re-paging the window must not change the figure.
    api.setTurns([60]);
    api.setTotals({ llmMs: 120 * MIN, toolMs: 51 * MIN, turns: 101, steps: 377 });
    await tick();
    results.stableAcrossPaging = taskText() === '任务总用时 2 小时 51 分';

    // 4) Tooltip explains the durable composition.
    const detail = taskDetail();
    results.tooltip = typeof detail === 'string' && detail.includes('模型') && detail.includes('工具') && detail.includes('101 轮');

    // 5) Reset → 0 s, stored as a durable baseTotal, then grows with new work.
    click();
    await tick();
    results.resetToZero = taskText() === '任务总用时 0 秒 · 自本轮起';
    const stored = store();
    results.resetStoredDurable = !!stored && stored.baseTotal === (171 * MIN);

    api.setTotals({ llmMs: 120 * MIN + 10 * MIN, toolMs: 51 * MIN, turns: 102, steps: 380 });
    await tick();
    results.growsAfterReset = taskText() === '任务总用时 10 分 0 秒 · 自本轮起';

    click(); // restore
    await tick();
    results.restoreFull = taskText() === '任务总用时 3 小时 1 分';
    results.restoreClearedStore = store() === null;

    // 6) React external-store contract: the merged snapshot must keep its
    //    object identity while both sources are unchanged (v0.5.1 regression).
    const stableView = { turns: [{ turn: 1, wall: 60000 }], stepCount: 1 };
    const face = { val: { llmMs: 1000, toolMs: 2000, turns: 1, steps: 2 }, getSnapshot() { return this.val }, subscribe() { return () => {} } };
    const sourceCtx = {
      uiConversation: { binding: () => ({ target: () => ({ getSnapshot: () => stableView, subscribe: () => () => {} }) }) },
      sessions: { binding: () => ({ session: { projections: { faceOf: () => face } } }) },
    };
    const source = api.createTurnStatsSource(sourceCtx, 'identity');
    const first = source.getSnapshot();
    const second = source.getSnapshot();
    results.snapshotIdentity = !!first && first === second && first.totals === face.val;
    results.snapshotHasTurns = !!first && Array.isArray(first.turns) && first.turns.length === 1;
    // A projection face may hand back the wire wrapper {ver,seq,val}.
    const wrappedVal = { llmMs: 5, toolMs: 6, turns: 2, steps: 3 };
    const wrappedFace = { getSnapshot: () => ({ ver: 1, seq: 3, val: wrappedVal }), subscribe: () => () => {} };
    const wrappedSource = api.createTurnStatsSource({
      uiConversation: { binding: () => ({ target: () => undefined }) },
      sessions: { binding: () => ({ session: { projections: { faceOf: () => wrappedFace } } }) },
    }, 'wrapped');
    const wrapped = wrappedSource.getSnapshot();
    const wrappedAgain = wrappedSource.getSnapshot();
    results.wrappedValUnwrapped = !!wrapped && wrapped.totals === wrappedVal;
    results.totalsOnlyStable = !!wrapped && wrapped === wrappedAgain && Array.isArray(wrapped.turns);

    // 7) Legacy v0.4.x baseline migrates to the durable form, keeping the
    //    displayed value (windowed 3 turns, 1 min at reset index 1).
    window.localStorage.setItem(PREFIX + SESSION, JSON.stringify({ baseIndex: 1, baseWall: 60000 }));
    api.setSession('footer-totals-other');
    api.setSession(SESSION);
    api.setTurns([60, 60, 60]);
    await tick();
    results.legacyDisplay = taskText() === '任务总用时 1 分 0 秒 · 自本轮起';
    api.setTotals({ llmMs: 120 * MIN, toolMs: 51 * MIN, turns: 101, steps: 377 });
    await tick();
    results.legacyKeepsDisplay = taskText() === '任务总用时 1 分 0 秒 · 自本轮起';
    const migrated = store();
    results.legacyMigrated = !!migrated && typeof migrated.baseTotal === 'number'
      && Math.abs(migrated.baseTotal - (171 * MIN - MIN)) < 1000;
  } catch (error) {
    results.error = String(error && error.stack ? error.stack : error);
  }
  const flags = Object.entries(results).filter(([, v]) => typeof v === 'boolean');
  results.ALL_PASS = flags.length > 0 && flags.every(([, v]) => v === true);
  document.getElementById('out').textContent = JSON.stringify(results, null, 1);
  document.title = 'done';
})();
</script>
</body></html>`;

const target = process.env.TEMP + '\\tps-footer-totals.html';
writeFileSync(target, html, 'utf8');
console.log(target);
