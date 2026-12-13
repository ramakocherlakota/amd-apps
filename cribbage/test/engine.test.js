// Run with: node cribbage/test/engine.test.js [games]
const C = require("../engine.js");
const Cards = require("../../shared/cards.js");
const assert = require("assert");

const S = { S: 0, H: 1, D: 2, C: 3 };
const R = { A: 0, J: 10, Q: 11, K: 12 };
const c = (s) => S[s.slice(-1)] * 13 + (R[s.slice(0, -1)] !== undefined ? R[s.slice(0, -1)] : Number(s.slice(0, -1)) - 1);
const cs = (str) => str.split(" ").map(c);

// A deliberately simple, independent scorer to check scoreHand against.
function brute(hand, starter, isCrib) {
  const all = hand.concat([starter]);
  let pts = 0;
  for (let m = 1; m < 32; m++) {
    const sub = all.filter((_, i) => m & (1 << i));
    if (sub.length >= 2 && C.sum(sub) === 15) pts += 2;
  }
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) if (Cards.rank(all[i]) === Cards.rank(all[j])) pts += 2;
  for (let L = 5; L >= 3; L--) {
    let count = 0;
    for (let m = 1; m < 32; m++) {
      const sub = all.filter((_, i) => m & (1 << i));
      if (sub.length !== L) continue;
      const r = sub.map(Cards.rank).sort((a, b) => a - b);
      if (r.every((x, k) => k === 0 || x === r[k - 1] + 1)) count++;
    }
    if (count) { pts += count * L; break; }
  }
  const s0 = Cards.suit(hand[0]);
  if (hand.every((x) => Cards.suit(x) === s0)) {
    if (Cards.suit(starter) === s0) pts += 5; else if (!isCrib) pts += 4;
  }
  if (hand.some((x) => Cards.rank(x) === 10 && Cards.suit(x) === Cards.suit(starter))) pts += 1;
  return pts;
}

let n = 0;
const t = (name, fn) => { fn(); n++; };

t("known hands", () => {
  assert.equal(C.scoreHand(cs("5H 5C 5D JS"), c("5S")).total, 29);        // the perfect hand
  assert.equal(C.scoreHand(cs("5H 5C 5D 5S"), c("KD")).total, 28);
  assert.equal(C.scoreHand(cs("4H 5H 6H 7H"), c("8H")).total, 14);        // 2 fifteens, run of 5, 5-card flush
  assert.equal(C.scoreHand(cs("3S 4H 4D 5C"), c("KS")).total, 10);        // double run of 3 (6) + pair (2) + K+5 (2)
  assert.equal(C.scoreHand(cs("4S 5H 5D 6C"), c("KS")).total, 16);        // double run 6 + pair 2 + four fifteens 8
  assert.equal(C.scoreHand(cs("AS 2D 3H 4C"), c("10S")).total, 4 + 4);    // run of 4; 10+2+3 and 10+4+A
  assert.equal(C.scoreHand(cs("2C 4D 6H 8S"), c("KD")).total, 0 + 0 + 0); // nineteen hand: nothing
  assert.equal(C.scoreHand(cs("9H 9C 9D 9S"), c("6S")).total, 12 + 8);    // four 9s; 9+6 four times
});

t("flushes: 4 in hand counts, but not in the crib", () => {
  assert.equal(C.scoreHand(cs("2H 4H 8H QH"), c("KS"), false).total, 4);
  assert.equal(C.scoreHand(cs("2H 4H 8H QH"), c("KS"), true).total, 0);
  assert.equal(C.scoreHand(cs("2H 4H 8H QH"), c("KH"), true).total, 5);
});

t("nobs only for the jack of the starter's suit", () => {
  assert.equal(C.scoreHand(cs("JS AH 7D 9C"), c("2S")).total, 1);
  assert.equal(C.scoreHand(cs("JS AH 7D 9C"), c("2H")).total, 0);
});

t("scoreHand agrees with an independent brute-force scorer on 20,000 random hands", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let k = 0; k < 20000; k++) {
    const d = Cards.shuffled(rnd);
    const hand = d.slice(0, 4), st = d[4], crib = k % 2 === 0;
    const got = C.scoreHand(hand, st, crib);
    assert.equal(got.total, brute(hand, st, crib), `hand ${hand.map(Cards.shortName)} + ${Cards.shortName(st)}`);
    assert.equal(got.items.reduce((s, it) => s + it.points, 0), got.total);
  }
});

t("pegging points", () => {
  assert.equal(C.pegPoints(cs("5H KD")).points, 2);           // fifteen
  assert.equal(C.pegPoints(cs("7H 7D")).points, 2);           // pair
  assert.equal(C.pegPoints(cs("7H 7D 7S")).points, 6);        // three of a kind
  assert.equal(C.pegPoints(cs("7H 7D 7S 7C")).points, 12);    // four of a kind (count 28)
  assert.equal(C.pegPoints(cs("4H 6D 5S")).points, 2 + 3);    // fifteen and a run of 3
  assert.equal(C.pegPoints(cs("4H 6D 5S 3C")).points, 4);     // run of 4 (count 18)
  assert.equal(C.pegPoints(cs("4H 6D 5S 6C")).points, 0);     // 4 6 5 6: no run in the last 3 or 4
  assert.equal(C.pegPoints(cs("KH QD JS AC")).points, 2);     // 31
  assert.equal(C.pegPoints(cs("KH QD 9S 2C")).points, 2);     // 31, no run
  assert.equal(C.pegPoints(cs("3H 5D 4S")).points, 3);        // run out of order
});

t("count aloud wording", () => {
  const parts = C.countAloud(C.scoreHand(cs("5H 5C 5D JS"), c("5S")));
  assert.equal(parts[0], "fifteen 2");
  assert.ok(parts[parts.length - 1].startsWith("his nobs") && parts[parts.length - 1].endsWith("29"));
});

console.log(`${n} rule tests passed`);

// ---------- Full games between computer players ----------
function playGame(levels, seed) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const nPlayers = levels.length;
  const st = C.newGame(nPlayers, 0, rnd);
  for (let guard = 0; guard < 200 && st.phase !== "over"; guard++) {
    const startScores = st.scores.slice();
    for (let p = 0; p < nPlayers; p++) {
      if (st.phase !== "discard") break;
      C.discard(st, p, C.chooseDiscard(st.hands[p], p === st.dealer, levels[p], [], rnd));
    }
    if (st.phase === "over") break;
    assert.equal(st.crib.length, 4);
    for (let steps = 0; st.phase === "peg"; steps++) {
      assert.ok(steps < 100, "pegging did not end");
      const p = st.peg.turn;
      if (C.mustGo(st, p)) C.go(st, p);
      else C.play(st, p, C.choosePlay(st, p, levels[p], rnd));
      assert.ok(st.phase !== "peg" || st.peg.count <= 31);
    }
    if (st.phase === "over") break;
    assert.equal(st.phase, "show");
    assert.ok(st.peg.left.every((h) => h.length === 0), "every card was pegged");
    while (!C.showDone(st) && st.phase !== "over") C.countNext(st);
    if (st.phase === "over") break;
    for (let p = 0; p < nPlayers; p++) assert.ok(st.scores[p] >= startScores[p]);
    C.nextDeal(st, rnd);
  }
  assert.equal(st.phase, "over");
  assert.equal(st.scores[st.winner], 121);
  return st;
}

const N = Number(process.argv[2] || 400);
for (const levels of [["medium", "easy"], ["easy", "medium"], ["medium", "medium"], ["medium", "easy", "easy"], ["medium", "easy", "medium", "easy"]]) {
  const wins = new Array(levels.length).fill(0);
  let deals = 0;
  for (let g = 0; g < N; g++) {
    const st = playGame(levels, 1000 + g * 7919);
    wins[st.winner]++;
    deals += st.handNo;
  }
  console.log(`${levels.join(" vs ")} over ${N} games: wins ${wins.join("-")}, ${(deals / N).toFixed(1)} deals per game`);
}
