// Run with: node poker/test/view.test.js
// Checks that a seat's view never gives away anything it shouldn't, and that the
// offline table plays complete games through views alone.
const H = require("../engine.js");
const AI = require("../ai.js");
const V = require("../view.js");
const LocalTable = require("../table-local.js");
const assert = require("assert");

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const clone = (x) => JSON.parse(JSON.stringify(x));

let n = 0;
const t = (name, fn) => { const t0 = Date.now(); fn(); n++; console.log(`  ok  ${name} (${Date.now() - t0} ms)`); };

// A legal move chosen without looking at any cards, so two games that differ only in
// hidden cards can be played identically.
function blindMove(tb, i, r) {
  const o = H.options(tb, i);
  const x = r();
  if (o.canRaise && x < 0.2) return { type: "raise", to: o.minRaiseTo + Math.floor(r() * 3) * tb.bb };
  if (!o.canCheck && x < 0.35) return { type: "fold" };
  return { type: o.canCheck ? "check" : "call" };
}
const players = (k) => [{ name: "You" }].concat(["Rose", "Hank", "Mae", "Ozzie", "Lou"].slice(0, k - 1).map((name) => ({ name, style: "solid" })));

t("a view hides the deck and other players' cards until they're shown", () => {
  for (let g = 0; g < 300; g++) {
    const tb = H.newTable(players(2 + (g % 5)));
    H.startHand(tb, rnd);
    for (let k = 0; k < 200 && tb.street !== "done"; k++) {
      const v = V.view(tb, 0);
      assert.equal(v.deck, undefined);
      assert.equal(v.events, undefined);
      assert.equal(v.players[0].hole.length, 2);
      for (let j = 1; j < v.players.length; j++) assert.deepEqual(v.players[j].hole, [], "someone else's cards leaked");
      assert.deepEqual(v.reasons, []);
      H.act(tb, tb.toAct, blindMove(tb, tb.toAct, rnd));
    }
    const v = V.view(tb, 0);
    const shown = new Set(tb.result.shown);
    v.players.forEach((p, j) => {
      if (j === 0 || shown.has(j)) assert.equal(p.hole.length, 2);
      else assert.deepEqual(p.hole, [], "a folded player's cards leaked");
    });
    for (const k of Object.keys(v.result.evals || {})) assert.ok(shown.has(Number(k)));
  }
});

t("swapping hidden cards never changes what a seat sees (the swap test)", () => {
  let compared = 0;
  for (let g = 0; g < 400; g++) {
    const np = 3 + (g % 4);
    const a = H.newTable(players(np));
    a.players.forEach((p) => { p.chips = 200 + Math.floor(rnd() * 1500); });   // varied stacks: all-ins and side pots
    H.startHand(a, rnd);
    a.events.length = 0;
    const b = clone(a);
    // In b: two other players swap hands, and one of their cards trades places with a
    // card at the bottom of the deck, which is never dealt.
    const j = 1 + Math.floor(rnd() * (np - 1));
    let k = 1 + Math.floor(rnd() * (np - 1)); if (k === j) k = 1 + (k % (np - 1));
    [b.players[j].hole, b.players[k].hole] = [b.players[k].hole, b.players[j].hole];
    [b.players[j].hole[0], b.deck[0]] = [b.deck[0], b.players[j].hole[0]];
    assert.notDeepEqual(a.players[j].hole, b.players[j].hole);
    let ra = 1000 + g, rb = 1000 + g;      // the same move choices in both games
    const r1 = () => ((ra = (ra * 1103515245 + 12345) % 2147483648) / 2147483648);
    const r2 = () => ((rb = (rb * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let s = 0; s < 200 && a.street !== "done"; s++) {
      assert.deepEqual(V.view(a, 0), V.view(b, 0), `views differ in game ${g}`);
      const i = a.toAct;
      H.act(a, i, blindMove(a, i, r1));
      H.act(b, i, blindMove(b, i, r2));
      const ea = V.events(a.events.splice(0), a), eb = V.events(b.events.splice(0), b);
      if (a.street !== "done") assert.deepEqual(ea, eb, `events differ in game ${g}`);
      compared++;
    }
    // At the end it's still identical unless one of the swapped players had to show.
    const shown = new Set(a.result.shown);
    if (!shown.has(j) && !shown.has(k)) assert.deepEqual(V.view(a, 0), V.view(b, 0), `final views differ in game ${g}`);
  }
  assert.ok(compared > 1000);
});

t("the rules helpers give the same answers on a view as on the real table", () => {
  for (let g = 0; g < 150; g++) {
    const tb = H.newTable(players(2 + (g % 5)));
    H.startHand(tb, rnd);
    for (let s = 0; s < 200 && tb.street !== "done"; s++) {
      const v = V.view(tb, 0);
      assert.equal(H.pot(v), H.pot(tb));
      assert.deepEqual(H.actingOrder(v), H.actingOrder(tb));
      assert.deepEqual(AI.ranges(v, 0), AI.ranges(tb, 0));
      if (tb.toAct === 0) {
        assert.deepEqual(H.options(v, 0), H.options(tb, 0));
        assert.deepEqual(AI.snapshot(v, 0), AI.snapshot(tb, 0));
      }
      H.act(tb, tb.toAct, blindMove(tb, tb.toAct, rnd));
    }
  }
});

t("the offline table plays whole games through frames", () => {
  const store = {};
  const got = [];
  const table = LocalTable.create({
    load: (k, d) => (k in store ? clone(store[k]) : d), save: (k, v) => { store[k] = clone(v); },
    opponents: players(6).slice(1), onFrames: (f) => got.push(...f), random: rnd,
  });
  assert.equal(table.hasGame(), false);
  table.newGame({ opponents: 4 });
  let hands = 0, reasonsSeen = 0;
  for (let s = 0; s < 20000 && hands < 300; s++) {
    const v = got.length ? got[got.length - 1].view : table.current();
    assert.equal(v.me, 0);
    assert.equal(v.deck, undefined);
    if (v.street === "done") {
      // The chips add up: nothing is created or lost (rebuys add a fresh stack).
      const total = v.players.reduce((x, p) => x + p.chips, 0);
      assert.equal(total, v.stack * (v.players.length + v.players.reduce((x, p) => x + p.rebuys, 0)));
      const shown = new Set(v.result.shown);
      for (const m of v.reasons) assert.ok(shown.has(m.player), "reasoning of a player who didn't show");
      reasonsSeen += v.reasons.length;
      hands++;
      table.nextHand();
      continue;
    }
    // It's always your turn when a batch of frames ends.
    assert.equal(v.toAct, 0);
    const before = got.length;
    table.act(blindMove(v, 0, rnd));
    const batch = got.slice(before);
    assert.ok(batch.length >= 1);
    const mine = batch[0].events.filter((e) => e.type === "action")[0];
    assert.ok(mine, "every move arrives as an action event");
    assert.equal(mine.player, 0, "the first frame is your move");
    for (const f of batch.slice(1)) assert.ok(f.events.some((e) => e.type === "action" && e.player !== 0), "one computer move per frame");
  }
  assert.equal(hands, 300);
  assert.ok(reasonsSeen > 0);
  // Moving out of turn does nothing.
  const v = got[got.length - 1].view;
  if (v.toAct !== 0) { const c = got.length; table.act({ type: "fold" }); assert.equal(got.length, c); }
  // A reload picks up exactly where it was.
  const again = LocalTable.create({ load: (k, d) => (k in store ? clone(store[k]) : d), save: () => {}, opponents: players(6).slice(1) });
  assert.ok(again.hasGame());
  assert.deepEqual(again.current(), table.current());
});

console.log(`${n} view tests passed`);
