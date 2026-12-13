/* Cribbage rules, scoring and computer strategy. No DOM; also runs under Node.
   Built for any number of players: 2 today, with 3 and 4 (partners) supported by
   the deal and pegging code so the screen can grow later. Cards come from
   shared/cards.js (0-51; rank 0 = ace ... 12 = king; aces are low). */
(function (root) {
  "use strict";
  const Cards = typeof module !== "undefined" && module.exports ? require("../shared/cards.js") : root.Cards;
  const { rank, suit } = Cards;

  const GAME_POINTS = 121;
  // Cards dealt to each player, and how many each puts in the crib. With 3 players
  // the dealer also adds one card from the deck to make the crib up to four.
  const DEAL = {
    2: { cards: 6, discard: 2, fromDeck: 0 },
    3: { cards: 5, discard: 1, fromDeck: 1 },
    4: { cards: 5, discard: 1, fromDeck: 0 },
  };

  const value = (c) => Math.min(rank(c) + 1, 10);   // counting value: picture cards are 10
  const sum = (cards) => cards.reduce((s, c) => s + value(c), 0);

  // ---------- Scoring a hand or crib ----------
  function subsets(cards, min) {
    const out = [];
    const n = cards.length;
    for (let mask = 1; mask < 1 << n; mask++) {
      const s = [];
      for (let i = 0; i < n; i++) if (mask & (1 << i)) s.push(cards[i]);
      if (s.length >= min) out.push(s);
    }
    return out;
  }

  /* Score four cards plus the starter. Returns the total and an itemized list in
     the order people count aloud: fifteens, pairs, runs, flush, nobs.
     Each item: { kind, cards, points }. */
  function scoreHand(hand, starter, isCrib) {
    const all = hand.concat([starter]);
    const items = [];
    // Fifteens: every combination adding up to 15 is worth 2.
    for (const s of subsets(all, 2)) {
      if (sum(s) === 15) items.push({ kind: "fifteen", cards: s, points: 2 });
    }
    // Pairs: 2 for each pair, so three of a kind is 6 and four of a kind is 12.
    const byRank = {};
    for (const c of all) (byRank[rank(c)] = byRank[rank(c)] || []).push(c);
    for (const r of Object.keys(byRank).map(Number).sort((a, b) => a - b)) {
      const g = byRank[r];
      if (g.length >= 2) items.push({ kind: "pair", cards: g, points: (g.length * (g.length - 1)) });
    }
    // Runs: the longest runs only; repeated ranks make several runs (a "double run").
    const ranks = Object.keys(byRank).map(Number).sort((a, b) => a - b);
    let i = 0;
    while (i < ranks.length) {
      let j = i;
      while (j + 1 < ranks.length && ranks[j + 1] === ranks[j] + 1) j++;
      const len = j - i + 1;
      if (len >= 3) {
        // every way to pick one card of each rank in the run
        let combos = [[]];
        for (let k = i; k <= j; k++) {
          const next = [];
          for (const combo of combos) for (const c of byRank[ranks[k]]) next.push(combo.concat([c]));
          combos = next;
        }
        for (const combo of combos) items.push({ kind: "run", cards: combo, points: len });
      }
      i = j + 1;
    }
    // Flush: four in the hand (or five, counting the starter); a crib needs all five.
    const s0 = suit(hand[0]);
    if (hand.every((c) => suit(c) === s0)) {
      if (suit(starter) === s0) items.push({ kind: "flush", cards: all, points: 5 });
      else if (!isCrib) items.push({ kind: "flush", cards: hand.slice(), points: 4 });
    }
    // Nobs: the jack of the starter's suit, in hand.
    const nobs = hand.find((c) => rank(c) === 10 && suit(c) === suit(starter));
    if (nobs !== undefined) items.push({ kind: "nobs", cards: [nobs], points: 1 });
    return { total: items.reduce((t, it) => t + it.points, 0), items };
  }

  // Points for the card just played, given everything played since the count was last 0.
  function pegPoints(seq) {
    const items = [];
    const count = sum(seq);
    if (count === 15) items.push({ kind: "fifteen", points: 2 });
    if (count === 31) items.push({ kind: "thirty-one", points: 2 });
    // pairs: how many of the last cards share the last card's rank
    let same = 1;
    for (let k = seq.length - 2; k >= 0 && rank(seq[k]) === rank(seq[seq.length - 1]); k--) same++;
    if (same >= 2) items.push({ kind: "pair", size: same, points: same * (same - 1) });
    // runs: the longest tail of 3+ cards whose ranks are all different and consecutive
    for (let len = seq.length; len >= 3; len--) {
      const tail = seq.slice(-len).map(rank).sort((a, b) => a - b);
      let ok = true;
      for (let k = 1; k < tail.length; k++) if (tail[k] !== tail[k - 1] + 1) { ok = false; break; }
      if (ok) { items.push({ kind: "run", size: len, points: len }); break; }
    }
    return { count, points: items.reduce((t, it) => t + it.points, 0), items };
  }

  // ---------- The game ----------
  /* State is a plain object (saved as JSON). Players are numbered 0..n-1; the
     screen calls 0 "you". Phases: "discard" -> "peg" -> "show" -> next deal, and
     "over" when someone reaches 121 (which can happen in the middle of a deal). */
  function newGame(n, dealer, random) {
    const st = {
      n, dealer, scores: new Array(n).fill(0), prev: new Array(n).fill(0),
      handNo: 0, winner: null, log: [],
    };
    deal(st, random);
    return st;
  }

  function deal(st, random) {
    const cfg = DEAL[st.n];
    const deck = Cards.shuffled(random);
    st.handNo++;
    st.hands = [];
    for (let p = 0; p < st.n; p++) st.hands.push([]);
    for (let k = 0; k < cfg.cards; k++) {
      for (let i = 1; i <= st.n; i++) st.hands[(st.dealer + i) % st.n].push(deck.pop());
    }
    st.crib = [];
    for (let k = 0; k < cfg.fromDeck; k++) st.crib.push(deck.pop());
    st.deck = deck;
    st.discarded = new Array(st.n).fill(false);
    st.starter = null;
    st.phase = "discard";
    st.kept = null;
    st.peg = null;
    st.show = null;
    st.events = [];
  }

  function addPoints(st, p, points, why) {
    if (!points || st.winner !== null) return;
    st.prev[p] = st.scores[p];
    st.scores[p] = Math.min(GAME_POINTS, st.scores[p] + points);
    st.events.push({ type: "score", player: p, points, why });
    if (st.scores[p] >= GAME_POINTS) {
      st.winner = p;
      st.phase = "over";
    }
  }

  // A player puts cards in the crib. When everyone has, the starter is cut.
  function discard(st, p, cards) {
    const cfg = DEAL[st.n];
    if (st.phase !== "discard" || st.discarded[p] || cards.length !== cfg.discard) throw new Error("bad discard");
    for (const c of cards) {
      const i = st.hands[p].indexOf(c);
      if (i < 0) throw new Error("card not in hand");
      st.hands[p].splice(i, 1);
      st.crib.push(c);
    }
    st.discarded[p] = true;
    if (st.discarded.every(Boolean)) cut(st);
  }

  function cut(st) {
    st.starter = st.deck.pop();
    st.events.push({ type: "cut", card: st.starter });
    // "His heels": a jack turned up scores 2 for the dealer.
    if (rank(st.starter) === 10) addPoints(st, st.dealer, 2, "his heels");
    st.kept = st.hands.map((h) => h.slice());           // the hands to show later
    st.peg = {
      left: st.hands.map((h) => h.slice()),             // cards not yet played
      seq: [], count: 0, said: new Array(st.n).fill(false), last: null,
      turn: (st.dealer + 1) % st.n, played: [],
    };
    if (st.phase !== "over") st.phase = "peg";
    st.events.push({ type: "turn", player: st.peg.turn });
  }

  function legalPlays(st, p) {
    if (st.phase !== "peg") return [];
    return st.peg.left[p].filter((c) => st.peg.count + value(c) <= 31);
  }
  // Must this player say "go" (it's their turn and nothing fits under 31)?
  function mustGo(st, p) {
    return st.phase === "peg" && st.peg.turn === p && st.peg.left[p].length > 0 && legalPlays(st, p).length === 0;
  }

  function play(st, p, c) {
    const pg = st.peg;
    if (st.phase !== "peg" || pg.turn !== p) throw new Error("not your turn");
    if (!legalPlays(st, p).includes(c)) throw new Error("illegal play");
    pg.left[p].splice(pg.left[p].indexOf(c), 1);
    pg.seq.push(c);
    pg.played.push({ player: p, card: c });
    pg.count += value(c);
    pg.last = p;
    const pts = pegPoints(pg.seq);
    st.events.push({ type: "play", player: p, card: c, count: pg.count, items: pts.items });
    addPoints(st, p, pts.points, "play");
    if (st.phase === "over") return;
    if (pg.count === 31) { resetCount(st); return; }
    if (pg.left.every((h) => h.length === 0)) { endPegging(st); return; }
    advance(st, p);
  }

  function go(st, p) {
    if (!mustGo(st, p)) throw new Error("go not allowed");
    st.peg.said[p] = true;
    st.events.push({ type: "go", player: p });
    advance(st, p);
  }

  /* Pass the turn on. Players who have said go, or have no cards, are skipped.
     If nobody can carry on, the last player to play scores 1 for the go and the
     count starts again from 0. */
  function advance(st, from) {
    const pg = st.peg;
    for (let k = 1; k <= st.n; k++) {
      const q = (from + k) % st.n;
      if (pg.left[q].length === 0 || pg.said[q]) continue;
      pg.turn = q;
      st.events.push({ type: "turn", player: q });
      return;
    }
    // Everyone with cards has said go: point for the last card played.
    addPoints(st, pg.last, 1, "go");
    if (st.phase === "over") return;
    resetCount(st);
  }

  function resetCount(st) {
    const pg = st.peg;
    st.events.push({ type: "reset", count: pg.count });
    pg.seq = [];
    pg.count = 0;
    pg.said = new Array(st.n).fill(false);
    if (pg.left.every((h) => h.length === 0)) { endPegging(st, true); return; }
    // The player after the last one to play leads the new count.
    advance(st, pg.last);
  }

  function endPegging(st, alreadyScored) {
    // One for the last card, unless it made 31 (already worth 2).
    if (!alreadyScored && st.peg.count !== 31) addPoints(st, st.peg.last, 1, "last card");
    if (st.phase === "over") return;
    st.phase = "show";
    // Hands are counted starting left of the dealer, the dealer last, then the crib.
    const steps = [];
    for (let i = 1; i <= st.n; i++) {
      const p = (st.dealer + i) % st.n;
      steps.push({ player: p, kind: "hand", cards: st.kept[p], result: scoreHand(st.kept[p], st.starter, false) });
    }
    steps.push({ player: st.dealer, kind: "crib", cards: st.crib.slice(), result: scoreHand(st.crib, st.starter, true) });
    st.show = { steps, next: 0 };
    st.events.push({ type: "show" });
  }

  // Count the next hand in the show. Returns the step, or null when all are counted.
  function countNext(st) {
    if (st.phase !== "show") return null;
    const step = st.show.steps[st.show.next];
    if (!step) return null;
    st.show.next++;
    addPoints(st, step.player, step.result.total, step.kind);
    return step;
  }
  function showDone(st) { return st.phase === "show" && st.show.next >= st.show.steps.length; }

  function nextDeal(st, random) {
    st.dealer = (st.dealer + 1) % st.n;
    deal(st, random);
  }

  // ---------- Computer strategy ----------
  /* Discard: try every way to choose the crib cards and keep the one with the best
     average score over every possible starter, plus (as dealer) or minus a rough
     value of the cards given to the crib. */
  function combos(arr, k) {
    if (k === 0) return [[]];
    const out = [];
    for (let i = 0; i <= arr.length - k; i++) {
      for (const rest of combos(arr.slice(i + 1), k - 1)) out.push([arr[i]].concat(rest));
    }
    return out;
  }

  function cribGuess(cards) {
    // Two cards' contribution to a crib: pairs, fifteens, fives and near-runs.
    let v = 0;
    for (const c of cards) if (rank(c) === 4) v += 1;            // fives
    if (cards.length === 2) {
      const [a, b] = cards;
      if (rank(a) === rank(b)) v += 2;
      if (value(a) + value(b) === 15) v += 2;
      if (Math.abs(rank(a) - rank(b)) === 1) v += 1;
      else if (Math.abs(rank(a) - rank(b)) === 2) v += 0.5;
      if (suit(a) === suit(b)) v += 0.2;
    }
    return v;
  }

  function chooseDiscard(hand, isDealer, level, seen, random) {
    const k = hand.length === 6 ? 2 : 1;
    const known = new Set(hand.concat(seen || []));
    const starters = [];
    for (let c = 0; c < 52; c++) if (!known.has(c)) starters.push(c);
    let best = null;
    for (const out of combos(hand, k)) {
      const keep = hand.filter((c) => !out.includes(c));
      let score;
      if (level === "easy") {
        // Easy keeps whatever already scores best, ignores the starter and the crib,
        // and sometimes just picks something.
        score = scoreHandNoStarter(keep) + (random || Math.random)() * 3;
      } else {
        let total = 0;
        for (const s of starters) total += scoreHand(keep, s, false).total;
        score = total / starters.length + (isDealer ? 1 : -1) * cribGuess(out);
      }
      if (!best || score > best.score) best = { out, score };
    }
    return best.out;
  }

  function scoreHandNoStarter(keep) {
    // Score the kept cards alone (fifteens, pairs, runs), for the easy player.
    let pts = 0;
    for (const s of subsets(keep, 2)) if (sum(s) === 15) pts += 2;
    for (let i = 0; i < keep.length; i++) for (let j = i + 1; j < keep.length; j++) if (rank(keep[i]) === rank(keep[j])) pts += 2;
    const rs = keep.map(rank).sort((a, b) => a - b);
    let run = 1, bestRun = 1;
    for (let i = 1; i < rs.length; i++) {
      if (rs[i] === rs[i - 1] + 1) { run++; bestRun = Math.max(bestRun, run); } else if (rs[i] !== rs[i - 1]) run = 1;
    }
    if (bestRun >= 3) pts += bestRun;
    return pts;
  }

  /* Pegging: score what the card earns now, minus the risk it hands the next
     player (leaving 5 or 21 invites a 15 or 31; a card the opponent can pair or
     extend into a run), plus small preferences (lead low, keep low cards for later). */
  function choosePlay(st, p, level, random) {
    const legal = legalPlays(st, p);
    if (!legal.length) return null;
    const rnd = random || Math.random;
    const pg = st.peg;
    if (level === "easy") {
      const scored = legal.map((c) => ({ c, pts: pegPoints(pg.seq.concat([c])).points }));
      const top = Math.max(...scored.map((x) => x.pts));
      if (top > 0 && rnd() < 0.7) return scored.find((x) => x.pts === top).c;
      return legal[Math.floor(rnd() * legal.length)];
    }
    let best = null;
    for (const c of legal) {
      const seq = pg.seq.concat([c]);
      const now = pegPoints(seq).points;
      const count = pg.count + value(c);
      let risk = 0;
      if (count === 5 || count === 21) risk += 1.2;           // any ten-card makes 15 / 31
      else {
        if (count < 15 && 15 - count <= 10) risk += 0.25;      // some card makes 15
        if (count < 31 && 31 - count <= 10) risk += 0.25;      // some card makes 31
      }
      risk += 0.6;                                             // they might pair it
      if (pg.seq.length && Math.abs(rank(c) - rank(pg.seq[pg.seq.length - 1])) <= 2 &&
          rank(c) !== rank(pg.seq[pg.seq.length - 1])) risk += 0.5;   // run chances
      let pref = 0;
      if (pg.seq.length === 0) {
        if (rank(c) === 4) pref -= 1;                          // don't lead a five
        if (value(c) <= 4) pref += 0.5;                        // lead low: no 15 possible
        if (pg.left[p].some((x) => x !== c && rank(x) === rank(c))) pref += 0.4;   // lead from a pair
      }
      pref += value(c) * 0.03;                                 // spend high cards, keep low ones for go
      const score = now - risk + pref + rnd() * 0.01;
      if (!best || score > best.score) best = { c, score };
    }
    return best.c;
  }

  // ---------- Words ----------
  function describeItem(it) {
    const names = it.cards ? it.cards.slice().sort(Cards.byRank).map((c) => Cards.RANK_NAMES[rank(c)]) : [];
    switch (it.kind) {
      case "fifteen": return `fifteen with ${Cards.list(names)}`;
      case "pair":
        if (it.cards.length === 2) return `a pair of ${Cards.RANK_PLURALS[rank(it.cards[0])]}`;
        return `${it.cards.length === 3 ? "three" : "four"} ${Cards.RANK_PLURALS[rank(it.cards[0])]}`;
      case "run": return `a run of ${names.join(", ")}`;
      case "flush": return `a ${it.points}-card flush in ${Cards.SUITS[suit(it.cards[0])]}`;
      case "nobs": return "his nobs (the jack of the starter's suit)";
    }
    return it.kind;
  }

  // "Fifteen 2, fifteen 4, a pair is 6, a run of 3 is 9..." the way people count aloud.
  function countAloud(result) {
    let running = 0;
    const parts = [];
    for (const it of result.items) {
      running += it.points;
      if (it.kind === "fifteen") parts.push(`fifteen ${running}`);
      else parts.push(`${describeItem(it)} makes ${running}`);
    }
    return parts;
  }

  function describePeg(items) {
    return items.map((it) => {
      if (it.kind === "fifteen") return "fifteen for 2";
      if (it.kind === "thirty-one") return "thirty-one for 2";
      if (it.kind === "pair") return it.size === 2 ? "a pair for 2" : it.size === 3 ? "three of a kind for 6" : "four of a kind for 12";
      if (it.kind === "run") return `a run of ${it.size} for ${it.size}`;
      return it.kind;
    });
  }

  const api = {
    GAME_POINTS, DEAL, value, sum, scoreHand, pegPoints,
    newGame, deal, discard, legalPlays, mustGo, play, go, countNext, showDone, nextDeal,
    chooseDiscard, choosePlay, cribGuess, describeItem, countAloud, describePeg,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Cribbage = api;
})(this);
