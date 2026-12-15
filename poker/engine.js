/* Texas Hold'em (no-limit) rules: hand ranking, betting, side pots, and an endless
   table where a player who runs out of chips buys back in. No DOM; also runs under
   Node. Cards come from shared/cards.js (0-51). Strategy and hand review are in
   ai.js. */
(function (root) {
  "use strict";
  const Cards = typeof module !== "undefined" && module.exports ? require("../shared/cards.js") : root.Cards;

  // Poker ranks: 0 = deuce ... 12 = ace (shared/cards.js has ace = 0).
  const pr = (c) => (Cards.rank(c) + 12) % 13;
  const suit = Cards.suit;
  const RANK_WORD = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "jack", "queen", "king", "ace"];
  const RANK_PLURAL = ["2s", "3s", "4s", "5s", "6s", "7s", "8s", "9s", "10s", "jacks", "queens", "kings", "aces"];
  const CATEGORY = ["High card", "Pair", "Two pair", "Three of a kind", "Straight", "Flush",
    "Full house", "Four of a kind", "Straight flush"];

  // ---------- Hand ranking ----------
  // Highest straight in a 13-bit rank mask (bit r = rank r present), or -1.
  // The ace also plays low (A-2-3-4-5, "the wheel"), whose high card is the 5.
  function straightHigh(mask) {
    for (let hi = 12; hi >= 4; hi--) {
      if (((mask >> (hi - 4)) & 31) === 31) return hi;
    }
    if ((mask & 0b1000000001111) === 0b1000000001111) return 3;
    return -1;
  }

  /* Rank the best five-card hand from 5 to 7 cards. Returns { score, cat, ranks }:
     a higher score is a better hand; equal scores tie. */
  function evaluate(cards) {
    const counts = new Array(13).fill(0);
    const suitMasks = [0, 0, 0, 0];
    const suitCounts = [0, 0, 0, 0];
    let mask = 0;
    for (const c of cards) {
      const r = pr(c), s = suit(c);
      counts[r]++;
      suitMasks[s] |= 1 << r;
      suitCounts[s]++;
      mask |= 1 << r;
    }
    let flushSuit = -1;
    for (let s = 0; s < 4; s++) if (suitCounts[s] >= 5) flushSuit = s;
    if (flushSuit >= 0) {
      const sf = straightHigh(suitMasks[flushSuit]);
      if (sf >= 0) return make(8, [sf]);
    }
    const quads = [], trips = [], pairs = [], singles = [];
    for (let r = 12; r >= 0; r--) {
      if (counts[r] === 4) quads.push(r);
      else if (counts[r] === 3) trips.push(r);
      else if (counts[r] === 2) pairs.push(r);
      else if (counts[r] === 1) singles.push(r);
    }
    const highest = (exclude, n) => {
      const out = [];
      for (let r = 12; r >= 0 && out.length < n; r--) if (counts[r] && !exclude.includes(r)) out.push(r);
      return out;
    };
    if (quads.length) return make(7, [quads[0]].concat(highest([quads[0]], 1)));
    if (trips.length && (trips.length > 1 || pairs.length)) {
      const pairPart = Math.max(trips[1] !== undefined ? trips[1] : -1, pairs[0] !== undefined ? pairs[0] : -1);
      return make(6, [trips[0], pairPart]);
    }
    if (flushSuit >= 0) {
      const fr = [];
      for (let r = 12; r >= 0 && fr.length < 5; r--) if (suitMasks[flushSuit] & (1 << r)) fr.push(r);
      return make(5, fr);
    }
    const st = straightHigh(mask);
    if (st >= 0) return make(4, [st]);
    if (trips.length) return make(3, [trips[0]].concat(highest([trips[0]], 2)));
    if (pairs.length >= 2) return make(2, [pairs[0], pairs[1]].concat(highest([pairs[0], pairs[1]], 1)));
    if (pairs.length) return make(1, [pairs[0]].concat(highest([pairs[0]], 3)));
    return make(0, highest([], 5));
  }
  function make(cat, ranks) {
    let score = cat;
    for (let i = 0; i < 5; i++) score = score * 13 + (ranks[i] !== undefined ? ranks[i] : 0);
    return { score, cat, ranks };
  }

  // "Two pair, kings and 7s", "Full house, queens full of 5s", "Flush, ace high"
  function describe(ev) {
    const [a, b] = ev.ranks;
    switch (ev.cat) {
      case 8: return a === 12 ? "Royal flush" : `Straight flush, ${RANK_WORD[a]} high`;
      case 7: return `Four of a kind, ${RANK_PLURAL[a]}`;
      case 6: return `Full house, ${RANK_PLURAL[a]} full of ${RANK_PLURAL[b]}`;
      case 5: return `Flush, ${RANK_WORD[a]} high`;
      case 4: return `Straight, ${RANK_WORD[a]} high`;
      case 3: return `Three of a kind, ${RANK_PLURAL[a]}`;
      case 2: return `Two pair, ${RANK_PLURAL[a]} and ${RANK_PLURAL[b]}`;
      case 1: return `A pair of ${RANK_PLURAL[a]}`;
      default: return `High card, ${RANK_WORD[a]}`;
    }
  }

  // The five cards that make the best hand (for showing them highlighted).
  function bestFive(cards) {
    let best = null;
    const n = cards.length;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++)
      for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
        const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
        const ev = evaluate(five);
        if (!best || ev.score > best.ev.score) best = { five, ev };
      }
    return best;
  }

  // ---------- The table ----------
  /* players: [{ name, style }], player 0 is you. Everyone starts with `stack` chips.
     A hand goes: blinds -> preflop -> flop -> turn -> river -> showdown ("done"). */
  function newTable(players, opts) {
    const o = Object.assign({ stack: 1000, sb: 10, bb: 20 }, opts || {});
    return {
      stack: o.stack, sb: o.sb, bb: o.bb,
      players: players.map((p) => ({ name: p.name, style: p.style, chips: o.stack, rebuys: 0 })),
      button: -1, handNo: 0, street: "waiting", events: [],
    };
  }

  const STREETS = ["preflop", "flop", "turn", "river"];
  const inHand = (t, i) => t.players[i].inHand && !t.players[i].folded;
  const canAct = (t, i) => inHand(t, i) && !t.players[i].allIn;
  const nextSeat = (t, from, test) => {
    for (let k = 1; k <= t.players.length; k++) {
      const i = (from + k) % t.players.length;
      if (test(i)) return i;
    }
    return -1;
  };

  function startHand(t, random) {
    const rnd = random || Math.random;
    // Anyone out of chips buys back in for a fresh stack (an endless table).
    t.players.forEach((p, i) => {
      if (p.chips <= 0) {
        p.chips = t.stack;
        p.rebuys++;
        t.events.push({ type: "rebuy", player: i, chips: t.stack });
      }
    });
    t.handNo++;
    t.deck = Cards.shuffled(rnd);
    t.board = [];
    t.players.forEach((p) => Object.assign(p, {
      inHand: true, folded: false, allIn: false, bet: 0, total: 0, acted: false, hole: [], last: null,
    }));
    t.button = nextSeat(t, t.button, () => true);
    const n = t.players.length;
    // Heads-up, the button posts the small blind and acts first before the flop.
    const sbSeat = n === 2 ? t.button : nextSeat(t, t.button, () => true);
    const bbSeat = nextSeat(t, sbSeat, () => true);
    t.sbSeat = sbSeat;
    t.bbSeat = bbSeat;
    for (let k = 0; k < 2; k++) for (let i = 1; i <= n; i++) t.players[(t.button + i) % n].hole.push(t.deck.pop());
    t.street = "preflop";
    t.currentBet = 0;
    t.minRaise = t.bb;
    t.history = [];          // every action this hand, for the review
    t.result = null;
    t.events.push({ type: "hand", handNo: t.handNo, button: t.button });
    postBlind(t, sbSeat, t.sb, "small blind");
    postBlind(t, bbSeat, t.bb, "big blind");
    t.currentBet = t.bb;
    t.lastRaiser = bbSeat;
    t.toAct = nextSeat(t, bbSeat, (i) => canAct(t, i));
    // Rare: everyone is all-in from the blinds.
    if (t.toAct < 0 || !needsAction(t)) finishRound(t);
  }

  function postBlind(t, i, amount, what) {
    const p = t.players[i];
    const a = Math.min(amount, p.chips);
    p.chips -= a;
    p.bet += a;
    p.total += a;
    if (p.chips === 0) p.allIn = true;
    t.history.push({ street: "preflop", player: i, type: "blind", what, amount: a, to: p.bet, allIn: p.allIn, potBefore: 0, toCall: 0, board: [] });
    t.events.push({ type: "blind", player: i, amount: a, what });
  }

  /* Players in this betting round (still in, or folded during it), in the order they act: before the
     flop starting left of the big blind (so the blinds act last); after it, starting
     left of the dealer button. */
  function actingOrder(t) {
    const n = t.players.length;
    const start = t.street === "preflop" ? t.bbSeat : t.button;
    const out = [];
    for (let k = 1; k <= n; k++) {
      const i = (start + k) % n;
      // Players who fold during this round keep their place, so your place doesn't shift.
      if (inHand(t, i) || t.history.some((h) => h.player === i && h.type === "fold" && h.street === t.street)) out.push(i);
    }
    return out;
  }

  const pot = (t) => t.players.reduce((s, p) => s + p.total, 0);

  // What player i may do now.
  function options(t, i) {
    const p = t.players[i];
    const toCall = Math.min(t.currentBet - p.bet, p.chips);
    const maxTo = p.bet + p.chips;                         // all in
    const minTo = Math.min(t.currentBet + t.minRaise, maxTo);
    return {
      toCall, canCheck: toCall === 0, minRaiseTo: minTo, maxRaiseTo: maxTo,
      canRaise: maxTo > t.currentBet && othersCanRespond(t, i),
    };
  }
  // No point raising if nobody else could call it.
  function othersCanRespond(t, i) {
    return t.players.some((p, j) => j !== i && canAct(t, j));
  }

  /* Apply an action for the player whose turn it is:
     { type: "fold" } | { type: "check" } | { type: "call" } | { type: "raise", to } */
  function act(t, i, action) {
    if (STREETS.indexOf(t.street) < 0 || t.toAct !== i) throw new Error("not your turn");
    const p = t.players[i];
    const o = options(t, i);
    const potBefore = pot(t);
    let type = action.type;
    let amount = 0;
    if (type === "check" && !o.canCheck) throw new Error("can't check");
    if (type === "call" && o.toCall === 0) type = "check";
    if (type === "fold") {
      p.folded = true;
    } else if (type === "call") {
      amount = o.toCall;
      p.chips -= amount; p.bet += amount; p.total += amount;
      if (p.chips === 0) p.allIn = true;
    } else if (type === "raise") {
      if (!o.canRaise) throw new Error("can't raise");
      // The first chips in on a street are a "bet"; after that it's a "raise".
      // (Before the flop the big blind counts as the bet.)
      const opening = t.currentBet === 0;
      let to = Math.max(o.minRaiseTo, Math.min(Math.round(action.to), o.maxRaiseTo));
      amount = to - p.bet;
      const raiseSize = to - t.currentBet;
      // A full raise sets the new minimum raise; a short all-in doesn't.
      if (raiseSize >= t.minRaise) t.minRaise = raiseSize;
      t.currentBet = Math.max(t.currentBet, to);
      p.chips -= amount; p.bet += amount; p.total += amount;
      if (p.chips === 0) p.allIn = true;
      t.lastRaiser = i;
      // Everyone else must respond to the raise.
      t.players.forEach((q, j) => { if (j !== i) q.acted = false; });
      type = opening ? "bet" : "raise";
    }
    p.acted = true;
    p.last = { type, amount, to: p.bet };
    const rec = { street: t.street, player: i, type, amount, to: p.bet, allIn: p.allIn, potBefore, toCall: o.toCall, board: t.board.slice() };
    t.history.push(rec);
    // The record's own "type" is the move (fold, call...); the event's type is "action".
    t.events.push(Object.assign({}, rec, { type: "action", action: type }));
    advance(t, i);
  }

  function needsAction(t) {
    return t.players.some((p, i) => canAct(t, i) && (!p.acted || p.bet < t.currentBet));
  }

  function advance(t, from) {
    const live = t.players.filter((p, i) => inHand(t, i));
    if (live.length === 1) { awardUncontested(t); return; }
    if (!needsAction(t)) { finishRound(t); return; }
    t.toAct = nextSeat(t, from, (i) => canAct(t, i) && (!t.players[i].acted || t.players[i].bet < t.currentBet));
  }

  function finishRound(t) {
    t.players.forEach((p) => { p.bet = 0; p.acted = false; });
    t.currentBet = 0;
    t.minRaise = t.bb;
    const live = t.players.filter((p, i) => inHand(t, i));
    if (live.length === 1) { awardUncontested(t); return; }
    const actors = t.players.filter((p, i) => canAct(t, i)).length;
    // Deal the next street; if at most one player can still bet, deal out the rest.
    while (true) {
      const k = STREETS.indexOf(t.street);
      if (k === 3) { showdown(t); return; }
      t.street = STREETS[k + 1];
      t.deck.pop();                                     // burn a card
      const n = t.street === "flop" ? 3 : 1;
      for (let j = 0; j < n; j++) t.board.push(t.deck.pop());
      t.events.push({ type: "street", street: t.street, board: t.board.slice() });
      if (actors >= 2) break;
    }
    t.toAct = nextSeat(t, t.button, (i) => canAct(t, i));
    t.lastRaiser = -1;
  }

  function awardUncontested(t) {
    const winner = t.players.findIndex((p, i) => inHand(t, i));
    const amount = pot(t);
    t.players[winner].chips += amount;
    t.result = { uncontested: true, pots: [{ amount, winners: [winner], eligible: [winner] }], winnings: { [winner]: amount }, shown: [] };
    t.events.push({ type: "win", players: [winner], amount, uncontested: true });
    endHand(t);
  }

  // Main pot and side pots: each level of contribution is a pot that only the
  // players who put in at least that much can win.
  function buildPots(t) {
    const contrib = t.players.map((p) => p.total);
    const levels = [...new Set(contrib.filter((x) => x > 0))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const lv of levels) {
      let amount = 0;
      contrib.forEach((c) => { amount += Math.max(0, Math.min(c, lv) - prev); });
      const eligible = t.players.map((p, i) => i).filter((i) => inHand(t, i) && contrib[i] >= lv);
      if (amount > 0) {
        if (pots.length && sameSet(pots[pots.length - 1].eligible, eligible)) pots[pots.length - 1].amount += amount;
        else pots.push({ amount, eligible });
      }
      prev = lv;
    }
    return pots;
  }
  const sameSet = (a, b) => a.length === b.length && a.every((x, k) => x === b[k]);

  function showdown(t) {
    t.street = "showdown";
    const evals = {};
    t.players.forEach((p, i) => { if (inHand(t, i)) evals[i] = evaluate(p.hole.concat(t.board)); });
    const pots = buildPots(t);
    const winnings = {};
    for (const pt of pots) {
      // A pot whose only eligible player is the one who over-bet just goes back to them.
      const best = Math.max(...pt.eligible.map((i) => evals[i].score));
      const winners = pt.eligible.filter((i) => evals[i].score === best);
      pt.winners = winners;
      const share = Math.floor(pt.amount / winners.length);
      let odd = pt.amount - share * winners.length;
      // Odd chips go to the first winner after the button.
      const order = winners.slice().sort((a, b) => ((a - t.button - 1 + 99 * t.players.length) % t.players.length) -
        ((b - t.button - 1 + 99 * t.players.length) % t.players.length));
      for (const w of order) {
        const amt = share + (odd > 0 ? 1 : 0);
        if (odd > 0) odd--;
        t.players[w].chips += amt;
        winnings[w] = (winnings[w] || 0) + amt;
      }
    }
    const shown = Object.keys(evals).map(Number);
    t.result = { uncontested: false, pots, winnings, evals, shown };
    t.events.push({ type: "showdown", pots, evals, winnings });
    endHand(t);
  }

  function endHand(t) {
    t.street = "done";
    t.toAct = -1;
  }

  const api = {
    pr, RANK_WORD, RANK_PLURAL, CATEGORY, evaluate, describe, bestFive, straightHigh,
    newTable, startHand, options, act, pot, buildPots, inHand, canAct, actingOrder, STREETS,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Holdem = api;
})(this);
