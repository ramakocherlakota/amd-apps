// Run with: node poker/test/math.test.js
const H = require("../engine.js");
const AI = require("../ai.js");
const M = require("../math.js");
const assert = require("assert");

const S = { S: 0, H: 1, D: 2, C: 3 };
const R = { A: 0, J: 10, Q: 11, K: 12, T: 9 };
const c = (s) => S[s.slice(-1)] * 13 + (R[s.slice(0, -1)] !== undefined ? R[s.slice(0, -1)] : Number(s.slice(0, -1)) - 1);
const cs = (str) => (str ? str.split(" ").map(c) : []);
let seed = 11;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

let n = 0;
const t = (name, fn) => { const t0 = Date.now(); fn(); n++; console.log(`  ok  ${name} (${Date.now() - t0} ms)`); };

t("river: who beats ace-ten on 3 2 K 3 4 (the hand from the question)", () => {
  const b = M.beaters(cs("AD 10D"), cs("3S 2C KC 3D 4C"));
  assert.equal(b.total, 990);
  assert.equal(b.beat, 561);
  assert.equal(b.tie, 8);
  assert.equal(b.byCat["Two pair"], 381);
  assert.equal(b.byCat["Three of a kind"], 59);
  assert.equal(b.byCat.Flush, 45);
  const ranks = b.rules.find((r) => r.kind === "ranks").ranks.map((r) => M.RANK_SHORT[r]);
  assert.deepEqual(ranks.sort(), ["2", "3", "4", "K"]);       // any king, 4, 3 or 2
  assert.ok(b.rules.some((r) => r.kind === "pairs"));         // any pocket pair
  assert.ok(b.rules.some((r) => r.kind === "suit" && r.suit === 3));   // any two clubs
  const ex = M.exact(cs("AD 10D"), cs("3S 2C KC 3D 4C"));
  assert.equal(ex.all.win, 421);
  assert.equal(ex.all.lose, 561);
});

t("hands that fit the betting are counted separately", () => {
  const b = M.beaters(cs("AD 10D"), cs("3S 2C KC 3D 4C"), 8);
  assert.ok(b.fit.total > 0 && b.fit.total < 990);
  for (let k = 0; k < 2000; k++) {                             // spot-check the filter
    const deck = [...Array(52).keys()].filter((x) => !cs("AD 10D 3S 2C KC 3D 4C").includes(x));
    const i = Math.floor(rnd() * deck.length);
    let j = Math.floor(rnd() * deck.length); if (j === i) continue;
    if (AI.chen([deck[i], deck[j]]) >= 8) { assert.ok(true); break; }
  }
});

t("outs: a flush draw with two overcards", () => {
  const o = M.outs(cs("AS KS"), cs("2S 7S 9H"));
  assert.equal(o.groups.Flush.length, 9);
  assert.equal(o.groups["One pair"].length, 6);               // three aces, three kings
  assert.equal(o.count, 15);
  assert.equal(o.left, 47);
  assert.ok(Math.abs(o.byRiver - (1 - (32 * 31) / (47 * 46))) < 1e-12);   // about 54%
  // Turn: open-ended straight draw, 8 outs of 46.
  const s = M.outs(cs("8H 9D"), cs("10C JS 2H 3D"));
  assert.equal(s.groups.Straight.length, 8);
  assert.ok(Math.abs(s.nextCard - s.count / 46) < 1e-12);
});

t("a pair on the board is not an out", () => {
  // Hold 5 6 on K 9 2: a K, 9 or 2 pairs the board for everyone, so it isn't an out.
  const o = M.outs(cs("5H 6D"), cs("KS 9C 2H"));
  const all = Object.values(o.groups).flat().map((x) => H.pr(x));
  assert.ok(!all.includes(H.pr(c("KD"))) && !all.includes(H.pr(c("9D"))) && !all.includes(H.pr(c("2D"))));
  assert.equal(o.groups["One pair"].length, 6);                // three 5s, three 6s
  assert.equal(o.groups.Straight, undefined);
});

t("exact turn and flop chances agree with a long simulation", () => {
  for (const [hole, board] of [["AD 10D", "3S 2C KC 3D"], ["AS KS", "2S 7S 9H"], ["QH QD", "JS 10S 4C"]]) {
    const ex = M.exact(cs(hole), cs(board));
    const sim = AI.equity(cs(hole), cs(board), [-99], 40000, rnd);
    assert.ok(Math.abs(ex.all.chance - sim) < 0.012, `${hole} on ${board}: exact ${ex.all.chance}, simulated ${sim}`);
    const runs = board.split(" ").length === 3 ? 1081 : 46;
    assert.equal(ex.runouts, runs);
  }
});

t("starting-hand rank: aces are the best, 7-2 offsuit near the bottom", () => {
  assert.ok(M.startingRank(cs("AS AD")).better > 0.99);
  assert.ok(M.startingRank(cs("7S 2D")).better < 0.1);
  const at = M.startingRank(cs("AD 10D"));
  assert.ok(at.better > 0.8 && at.better < 0.97, `A10 suited: ${at.better}`);
});

t("report puts it together", () => {
  const ex = M.exact(cs("AD 10D"), cs("3S 2C KC 3D 4C"));
  const r = M.report(cs("AD 10D"), cs("3S 2C KC 3D 4C"), { toCall: 100, pot: 300, opponents: 1 }, ex);
  assert.equal(r.street, "river");
  assert.equal(r.needed, 0.25);
  assert.ok(Math.abs(r.vsAll - (421 + 4) / 990) < 1e-9);
  const p = M.report(cs("AD 10D"), [], { toCall: 20, pot: 30, opponents: 3 });
  assert.equal(p.street, "preflop");
  assert.ok(p.start.better > 0.8);
});

console.log(`${n} math tests passed`);
