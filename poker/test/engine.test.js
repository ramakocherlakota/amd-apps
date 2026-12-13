// Run with: node poker/test/engine.test.js
const H = require("../engine.js");
const Cards = require("../../shared/cards.js");
const assert = require("assert");

const S = { S: 0, H: 1, D: 2, C: 3 };
const R = { A: 0, J: 10, Q: 11, K: 12, T: 9 };
const c = (s) => S[s.slice(-1)] * 13 + (R[s.slice(0, -1)] !== undefined ? R[s.slice(0, -1)] : Number(s.slice(0, -1)) - 1);
const cs = (str) => str.split(" ").map(c);
const ev = (str) => H.evaluate(cs(str));

let n = 0;
const t = (name, fn) => { const t0 = Date.now(); fn(); n++; console.log(`  ok  ${name} (${Date.now() - t0} ms)`); };

t("every five-card hand: category counts match the known totals", () => {
  const counts = new Array(9).fill(0);
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c1 = b + 1; c1 < 52; c1++)
    for (let d = c1 + 1; d < 52; d++) for (let e = d + 1; e < 52; e++) counts[H.evaluate([a, b, c1, d, e]).cat]++;
  // high card, pair, two pair, trips, straight, flush, full house, quads, straight flush
  assert.deepEqual(counts, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
});

t("seven cards: same as the best of the 21 five-card hands (20,000 random deals)", () => {
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let k = 0; k < 20000; k++) {
    const seven = Cards.shuffled(rnd).slice(0, 7);
    assert.equal(H.evaluate(seven).score, H.bestFive(seven).ev.score);
  }
});

t("tie-breaks and special cases", () => {
  assert.ok(ev("AS 2D 3H 4C 5S").score < ev("2S 3D 4H 5C 6S").score);       // the wheel is the lowest straight
  assert.equal(H.describe(ev("AS 2D 3H 4C 5S")), "Straight, 5 high");
  assert.ok(ev("2H 4H 6H 8H 9H").score > ev("TS JD QH KC AS").score);       // any flush beats any straight
  assert.ok(ev("KS KD KH 2C 2S").score > ev("QS QD QH AC AS").score);       // full houses: trips first
  assert.ok(ev("AS AD 9H 8C 3S").score > ev("AH AC 9D 8S 2S").score);       // pair of aces, last kicker
  assert.equal(ev("AS AD 9H 8C 3S").score, ev("AH AC 9D 8H 3C").score);     // exact tie
  assert.equal(H.describe(ev("TS JS QS KS AS")), "Royal flush");
  assert.equal(H.describe(ev("KS KD 7H 7C 2S")), "Two pair, kings and 7s");
  assert.equal(H.describe(H.evaluate(cs("KS KD KH 7C 7S 7D 2H"))), "Full house, kings full of 7s");  // two sets of trips
  assert.equal(H.describe(H.evaluate(cs("2S 3S 4S 5S 6D AS 9H"))), "Straight flush, 5 high");
  assert.equal(H.describe(H.evaluate(cs("9S 9D 9H 9C KS 2D 3H"))), "Four of a kind, 9s");
});

// Helper: a table where we choose the cards.
function rigged(stacks, holes, board, button) {
  const tb = H.newTable(stacks.map((_, i) => ({ name: "P" + i, style: "solid" })));
  tb.players.forEach((p, i) => { p.chips = stacks[i]; });
  tb.button = button - 1;
  H.startHand(tb, Math.random);
  // swap in the chosen cards
  tb.players.forEach((p, i) => { p.hole = cs(holes[i]); });
  const used = new Set(tb.players.flatMap((p) => p.hole).concat(cs(board)));
  tb.deck = tb.deck.filter((x) => !used.has(x));
  // deck pops from the end: burn, flop x3, burn, turn, burn, river
  const b = cs(board);
  tb.deck.push(b[4], 99, b[3], 99, b[2], b[1], b[0], 99);
  tb.deck = tb.deck.map((x) => (x === 99 ? tb.deck.find((y) => y !== 99 && !b.includes(y)) : x));
  return tb;
}
const total = (tb) => tb.players.reduce((s, p) => s + p.chips, 0);

t("side pots: three all-ins of different sizes", () => {
  // P0 has 100, P1 300, P2 1000; everyone all in preflop.
  const tb = rigged([100, 300, 1000], ["AS AD", "KS KD", "QS QD"], "2C 7H 9S JD 3C", 0);
  const before = total(tb) + H.pot(tb);
  while (tb.street !== "done") {
    const i = tb.toAct;
    const o = H.options(tb, i);
    if (o.canRaise) H.act(tb, i, { type: "raise", to: o.maxRaiseTo });
    else H.act(tb, i, { type: "call" });
  }
  assert.equal(total(tb), before, "no chips created or lost");
  const pots = tb.result.pots;
  assert.equal(pots[0].amount, 300); assert.deepEqual(pots[0].winners, [0]);   // aces win the main pot
  assert.equal(pots[1].amount, 400); assert.deepEqual(pots[1].winners, [1]);   // kings win the side pot
  assert.equal(pots.length, 2);    // P2 can only match 300: nobody is left to call more
  assert.deepEqual(tb.players.map((p) => p.chips), [300, 400, 700]);
});

t("split pot when the board plays", () => {
  const tb = rigged([500, 500], ["2S 3D", "2H 3C"], "TS JD QH KC AS", 0);
  while (tb.street !== "done") H.act(tb, tb.toAct, { type: "call" });
  assert.deepEqual(tb.result.pots[0].winners.sort(), [0, 1]);
  assert.deepEqual(tb.players.map((p) => p.chips), [500, 500]);
});

t("heads-up: the button posts the small blind and acts first before the flop", () => {
  const tb = H.newTable([{ name: "A" }, { name: "B" }]);
  H.startHand(tb);
  assert.equal(tb.sbSeat, tb.button);
  assert.equal(tb.toAct, tb.button);
  H.act(tb, tb.toAct, { type: "call" });             // button limps
  assert.equal(tb.toAct, tb.bbSeat);                  // big blind gets the option
  assert.equal(H.options(tb, tb.bbSeat).canCheck, true);
  H.act(tb, tb.toAct, { type: "check" });
  assert.equal(tb.street, "flop");
  assert.equal(tb.toAct, tb.bbSeat);                  // after the flop the big blind acts first
});

t("minimum raise: a raise must be at least the size of the last raise", () => {
  const tb = H.newTable([{ name: "A" }, { name: "B" }, { name: "C" }]);
  H.startHand(tb);
  const i = tb.toAct;
  assert.equal(H.options(tb, i).minRaiseTo, 40);       // 20 big blind -> at least 40
  H.act(tb, i, { type: "raise", to: 100 });            // raise of 80
  assert.equal(H.options(tb, tb.toAct).minRaiseTo, 180);
  H.act(tb, tb.toAct, { type: "raise", to: 50 });      // too small: bumped up to the minimum
  assert.equal(tb.currentBet, 180);
});

t("thousands of random hands: chips are never created or lost, every hand ends", () => {
  let seed = 3;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (const players of [2, 3, 4, 5, 6]) {
    const tb = H.newTable(Array.from({ length: players }, (_, i) => ({ name: "P" + i })), { stack: 300 });
    for (let h = 0; h < 1500; h++) {
      H.startHand(tb, rnd);
      const expected = tb.players.reduce((s, p) => s + p.rebuys, 0) * tb.stack + players * tb.stack;
      for (let steps = 0; tb.street !== "done"; steps++) {
        assert.ok(steps < 200, "hand did not end");
        const i = tb.toAct;
        const o = H.options(tb, i);
        const r = rnd();
        if (r < 0.15 && !o.canCheck) H.act(tb, i, { type: "fold" });
        else if (r < 0.35 && o.canRaise) H.act(tb, i, { type: "raise", to: o.minRaiseTo + Math.floor(rnd() * (o.maxRaiseTo - o.minRaiseTo + 1)) });
        else H.act(tb, i, { type: o.canCheck ? "check" : "call" });
        assert.ok(tb.players.every((p) => p.chips >= 0));
        assert.equal(tb.players.reduce((s, p) => s + p.chips, 0) + H.pot(tb) * (tb.street === "done" ? 0 : 1), expected);
      }
      assert.equal(tb.players.reduce((s, p) => s + p.chips, 0), expected);
      if (!tb.result.uncontested) assert.equal(tb.board.length, 5);
    }
  }
});

console.log(`${n} engine tests passed`);
