// Run with: node poker/test/ai.test.js
const H = require("../engine.js");
const AI = require("../ai.js");
const assert = require("assert");

const S = { S: 0, H: 1, D: 2, C: 3 };
const R = { A: 0, J: 10, Q: 11, K: 12, T: 9 };
const c = (s) => S[s.slice(-1)] * 13 + (R[s.slice(0, -1)] !== undefined ? R[s.slice(0, -1)] : Number(s.slice(0, -1)) - 1);
const cs = (str) => (str ? str.split(" ").map(c) : []);
let seed = 5;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const near = (x, want, tol, what) => assert.ok(Math.abs(x - want) <= tol, `${what}: got ${x.toFixed(3)}, want ${want} ± ${tol}`);

let n = 0;
const t = (name, fn) => { const t0 = Date.now(); fn(); n++; console.log(`  ok  ${name} (${Date.now() - t0} ms)`); };

t("starting-hand scores (Chen formula)", () => {
  assert.equal(AI.chen(cs("AS AD")), 20);
  assert.equal(AI.chen(cs("KS KD")), 16);
  assert.equal(AI.chen(cs("2S 2D")), 5);
  assert.equal(AI.chen(cs("AS KS")), 12);
  assert.equal(AI.chen(cs("7S 2D")), -1);
});

t("winning chances match known figures", () => {
  // Against one random hand: aces about 85%, AK suited about 67%, 7-2 offsuit about 35%.
  near(AI.equity(cs("AS AD"), [], [-99], 20000, rnd), 0.852, 0.02, "aces vs random");
  near(AI.equity(cs("AS KS"), [], [-99], 20000, rnd), 0.670, 0.02, "AK suited vs random");
  near(AI.equity(cs("7S 2D"), [], [-99], 20000, rnd), 0.346, 0.02, "7-2 offsuit vs random");
  // Against three random hands, aces win about 64%.
  near(AI.equity(cs("AS AD"), [], [-99, -99, -99], 20000, rnd), 0.64, 0.025, "aces vs three");
  // Made hands: a royal flush can't lose; a pair of 2s on a scary board rarely wins.
  assert.equal(AI.equity(cs("AS KS"), cs("QS JS TS"), [-99], 2000, rnd), 1);
  // A range makes the same hand weaker: kings vs someone who raised (strong hands).
  assert.ok(AI.equity(cs("KS KD"), [], [8], 6000, rnd) < AI.equity(cs("KS KD"), [], [-99], 6000, rnd) - 0.05);
});

t("the review spots clear mistakes and approves good plays", () => {
  const snap = (hole, board, pot, toCall, opps) => ({ street: board.length ? (board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river") : "preflop",
    hole: cs(hole), board: cs(board), pot, toCall, chips: 1000, bet: 0, ranges: new Array(opps).fill(-99), opponents: opps });
  const g = AI.review([
    { snap: snap("AS AD", "", 60, 40, 1), action: { type: "fold" } },                 // folding aces for 40
    { snap: snap("7S 2D", "KH QH 9C", 400, 400, 1), action: { type: "call" } },       // calling a pot bet with nothing
    { snap: snap("AS AD", "AH AC 2S", 100, 50, 1), action: { type: "call" } },        // four aces: calling is fine, raising better
    { snap: snap("QS JD", "", 60, 40, 2), action: { type: "fold" } },                 // reasonable either way
    { snap: snap("9S 9D", "9H 4C 2S", 80, 0, 1), action: { type: "check" } },         // checked a set
  ], rnd, 4000);
  assert.equal(g[0].verdict, "mistake");
  assert.equal(g[1].verdict, "mistake");
  assert.notEqual(g[2].verdict, "mistake");
  assert.notEqual(g[3].verdict, "mistake");
  assert.equal(g[4].verdict, "ok");
  for (const x of g) assert.ok(x.why.length > 20);
  console.log("      e.g. " + g[1].what + ": " + g[1].why);
});

t("computer players beat a random player over many hands, and decide quickly", () => {
  const styles = ["careful", "solid", "loose", "bluffer", "wild"];
  let slowest = 0;
  const tb = H.newTable([{ name: "Random", style: null }].concat(styles.slice(0, 3).map((s) => ({ name: s, style: s }))));
  for (let h = 0; h < 600; h++) {
    H.startHand(tb, rnd);
    while (tb.street !== "done") {
      const i = tb.toAct;
      if (i === 0) {
        const o = H.options(tb, i);
        const r = rnd();
        if (r < 0.3 && !o.canCheck) H.act(tb, i, { type: "fold" });
        else if (r < 0.5 && o.canRaise) H.act(tb, i, { type: "raise", to: o.minRaiseTo + Math.floor(rnd() * (o.maxRaiseTo - o.minRaiseTo + 1) * 0.3) });
        else H.act(tb, i, { type: o.canCheck ? "check" : "call" });
      } else {
        const t0 = Date.now();
        H.act(tb, i, AI.decide(tb, i, rnd));
        slowest = Math.max(slowest, Date.now() - t0);
      }
    }
  }
  const net = tb.players.map((p) => p.chips - tb.stack * (1 + p.rebuys));
  console.log(`      net chips after 600 hands: ${tb.players.map((p, i) => `${p.name} ${net[i] >= 0 ? "+" : ""}${net[i]}`).join(", ")}; slowest decision ${slowest} ms`);
  assert.ok(net[0] < 0, "the random player should lose");
  assert.ok(net.slice(1).reduce((a, b) => a + b, 0) > 0);
  assert.ok(slowest < 250, "decisions should be quick");
});

t("all five styles play full hands without errors", () => {
  const styles = ["careful", "solid", "loose", "bluffer", "wild"];
  const tb = H.newTable(styles.map((s) => ({ name: s, style: s })).concat([{ name: "solid2", style: "solid" }]));
  const acts = {};
  for (let h = 0; h < 300; h++) {
    H.startHand(tb, rnd);
    while (tb.street !== "done") {
      const i = tb.toAct;
      const a = AI.decide(tb, i, rnd, 200);
      acts[a.type] = (acts[a.type] || 0) + 1;
      H.act(tb, i, a);
    }
  }
  console.log("      actions taken: " + JSON.stringify(acts));
  for (const k of ["fold", "check", "call", "raise"]) assert.ok(acts[k] > 0, `some ${k}s`);
});

console.log(`${n} strategy tests passed`);
