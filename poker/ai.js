/* Texas Hold'em strategy and hand review.
   - equity(): how often a hand wins, by dealing out thousands of imaginary
     finishes against opponents holding the kinds of hands their betting suggests.
   - decide(): a computer player's move, shaped by its playing style.
   - snapshot()/review(): record each of your decisions and, after the hand, grade
     them ("What did I do wrong?").
   The computer players only ever use their own cards, the board and the betting:
   never your cards or the deck. Needs engine.js (window.Holdem). */
(function (root) {
  "use strict";
  const isNode = typeof module !== "undefined" && module.exports;
  const H = isNode ? require("./engine.js") : root.Holdem;
  const Cards = isNode ? require("../shared/cards.js") : root.Cards;

  // ---------- Starting-hand strength (the Chen formula) ----------
  /* A quick score for two hole cards: about 20 for aces, 5 for a small pair,
     0 or less for junk. Used to guess what range of hands a player who bet or
     called might hold. */
  function chen(hole) {
    const [a, b] = hole.map(H.pr).sort((x, y) => y - x);
    const pts = (r) => (r === 12 ? 10 : r === 11 ? 8 : r === 10 ? 7 : r === 9 ? 6 : (r + 2) / 2);
    let s = pts(a);
    if (a === b) return Math.max(5, Math.ceil(s * 2));
    if (Cards.suit(hole[0]) === Cards.suit(hole[1])) s += 2;
    const gap = a - b - 1;
    s -= gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
    if (gap <= 1 && a < 10) s += 1;
    return Math.ceil(s);
  }

  /* The same score, step by step, for teaching: [{ text, change, total }], plus the
     final score. Must always agree with chen(). */
  const RANK_SAY = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "jack", "queen", "king", "ace"];
  function chenSteps(hole) {
    const [a, b] = hole.map(H.pr).sort((x, y) => y - x);
    const pts = (r) => (r === 12 ? 10 : r === 11 ? 8 : r === 10 ? 7 : r === 9 ? 6 : (r + 2) / 2);
    const steps = [];
    let s = pts(a);
    const how = a >= 9 ? "ace 10, king 8, queen 7, jack 6" : "half its number";
    const halfText = (x) => (x % 1 ? `${Math.floor(x) || ""}½` : String(x));
    steps.push({ text: `Start with the higher card: ${RANK_SAY[a] === "ace" || RANK_SAY[a] === "8" ? "an" : "a"} ${RANK_SAY[a]} is worth ${halfText(s)} (${how})`, change: s, total: s });
    if (a === b) {
      const doubled = s * 2;
      steps.push({ text: `A pair: double it`, change: doubled - s, total: doubled });
      let total = doubled;
      if (doubled < 5) { steps.push({ text: "A pair always scores at least 5", change: 5 - doubled, total: 5 }); total = 5; }
      if (Math.ceil(total) !== total) { steps.push({ text: "Round up", change: Math.ceil(total) - total, total: Math.ceil(total) }); total = Math.ceil(total); }
      return { steps, score: total };
    }
    const suited = Cards.suit(hole[0]) === Cards.suit(hole[1]);
    s += suited ? 2 : 0;
    steps.push({ text: suited ? "Same suit: add 2" : "Different suits: add nothing", change: suited ? 2 : 0, total: s });
    const gap = a - b - 1;
    const minus = gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
    s -= minus;
    const between = [];
    for (let r = a - 1; r > b; r--) between.push(RANK_SAY[r]);
    const gapText = gap <= 0 ? "No gap between them (they're in a row): take off nothing"
      : `Gap of ${gap} between them (${between.length <= 4 ? between.join(", ") : between.slice(0, 3).join(", ") + "…"}): take off ${minus}` +
        (gap >= 4 ? " (a gap of 4 or more always takes off 5)" : "");
    steps.push({ text: gapText, change: -minus, total: s });
    if (gap <= 1 && a < 10) {
      s += 1;
      steps.push({ text: "Both below a queen, and in a row or one apart (good for straights): add 1", change: 1, total: s });
    }
    if (Math.ceil(s) !== s) steps.push({ text: "Round up", change: Math.ceil(s) - s, total: Math.ceil(s) });
    return { steps, score: Math.ceil(s) };
  }

  // ---------- Winning chances ----------
  /* Share of the pot this hand wins on average against `ranges.length` opponents.
     ranges[k] is the weakest Chen score opponent k is assumed to have (from their
     betting); hands below it are re-dealt. Ties count as a share. */
  function equity(hole, board, ranges, sims, random) {
    const rnd = random || Math.random;
    const known = new Set(hole.concat(board));
    const deck = [];
    for (let c = 0; c < 52; c++) if (!known.has(c)) deck.push(c);
    let won = 0;
    for (let s = 0; s < sims; s++) {
      let top = deck.length;
      const draw = () => {             // partial Fisher-Yates: take a random unused card
        const j = Math.floor(rnd() * top);
        const c = deck[j];
        top--;
        deck[j] = deck[top];
        deck[top] = c;
        return c;
      };
      const opps = [];
      for (const min of ranges) {
        let h = [draw(), draw()];
        for (let tries = 0; min > -99 && chen(h) < min && tries < 25; tries++) {
          top += 2;                    // put them back and try again
          h = [draw(), draw()];
        }
        opps.push(h);
      }
      const full = board.slice();
      while (full.length < 5) full.push(draw());
      const mine = H.evaluate(hole.concat(full)).score;
      let best = 0, ties = 0;
      for (const h of opps) {
        const sc = H.evaluate(h.concat(full)).score;
        if (sc > best) { best = sc; ties = 0; }
        if (sc === best) ties++;
      }
      if (mine > best) won += 1;
      else if (mine === best) won += 1 / (ties + 1);
    }
    return won / sims;
  }

  // ---------- What the betting says ----------
  /* For each opponent still in the hand: the weakest starting hand they'd likely
     play given what they've done. Raising suggests a strong range; calling, a
     medium one; checking or posting a blind, anything. */
  function ranges(t, me) {
    const out = [];
    t.players.forEach((p, i) => {
      if (i === me || !H.inHand(t, i)) return;
      let min = -99;
      for (const h of t.history) {
        if (h.player !== i) continue;
        if (h.type === "raise" || h.type === "bet") min = Math.max(min, h.street === "preflop" ? 8 : 6);
        else if (h.type === "call") min = Math.max(min, h.street === "preflop" ? 4 : 3);
      }
      out.push(min);
    });
    return out;
  }

  // ---------- Playing styles ----------
  // raise: how strong (relative to an even share) before raising; call: extra edge
  // wanted before calling; bluff: how often to bet with nothing; size: bet size as a
  // share of the pot.
  const STYLES = {
    careful: { label: "careful", raise: 1.7, call: 0.06, bluff: 0.03, size: 0.6 },
    solid:   { label: "solid", raise: 1.55, call: 0.02, bluff: 0.08, size: 0.7 },
    loose:   { label: "likes to play lots of hands", raise: 1.5, call: -0.05, bluff: 0.08, size: 0.6 },
    bluffer: { label: "likes to bluff", raise: 1.45, call: 0.0, bluff: 0.22, size: 0.9 },
    wild:    { label: "bets big", raise: 1.35, call: -0.06, bluff: 0.15, size: 1.2 },
  };

  /* A computer player's move. Returns an action for engine.act(). */
  function decide(t, i, random, sims) {
    const rnd = random || Math.random;
    const p = t.players[i];
    const st = STYLES[p.style] || STYLES.solid;
    const o = H.options(t, i);
    const rg = ranges(t, i);
    const n = rg.length;
    const eq = equity(p.hole, t.board, rg, sims || 400, rnd) + (rnd() - 0.5) * 0.06;
    const potNow = H.pot(t);
    const potOdds = o.toCall / (potNow + o.toCall || 1);
    const rel = eq * (n + 1);                    // 1.0 = an even share
    const sizeTo = (frac) => {
      if (t.street === "preflop") return Math.max(o.minRaiseTo, t.currentBet * 3);
      return Math.max(o.minRaiseTo, t.currentBet + Math.round((potNow + o.toCall) * frac / t.bb) * t.bb);
    };
    // What it was thinking, for "Why did they bet like that?"
    const why = (kind) => ({ kind, eq: Math.max(0, Math.min(1, eq)), potOdds, n, toCall: o.toCall, pot: potNow, style: p.style, ranges: rg });
    // Strong: raise (bigger with a monster; sometimes just call to slow-play).
    if (o.canRaise && rel >= st.raise && rnd() > 0.12) {
      const frac = rel >= st.raise * 1.5 ? st.size * 1.4 : st.size;
      let to = sizeTo(frac);
      const short = p.chips + p.bet - to < potNow * 0.5;
      if (short) to = o.maxRaiseTo;   // short: just go all in
      return { type: "raise", to: Math.min(to, o.maxRaiseTo), why: why(short ? "value-short" : rel >= st.raise * 1.5 ? "value-big" : "value") };
    }
    if (o.canCheck) {
      // Nothing to call: sometimes bet as a bluff, more often with fewer opponents. Only with
      // a weak hand (a medium one may win anyway, so it checks), and never risking all its
      // chips on a bluff unless it has little left compared with the pot.
      const bluffTo = Math.min(sizeTo(st.size), o.maxRaiseTo);
      const wholeStack = bluffTo >= o.maxRaiseTo && p.chips > potNow;
      if (o.canRaise && rel < 0.75 && !wholeStack &&
          rnd() < st.bluff / Math.max(1, n - 0.5) * (t.street === "river" ? 1.3 : 1)) {
        return { type: "raise", to: bluffTo, why: why("bluff") };
      }
      if (o.canRaise && rel < 0.75) return { type: "check", why: why("check-weak") };
      return { type: "check", why: why(!o.canRaise ? "check-only" : rel >= st.raise ? "slowplay" : "check-medium") };
    }
    // Facing a bet: call when the chances beat the price.
    if (eq >= potOdds + st.call) return { type: "call", why: why("call-odds") };
    // A cheap call with a decent hand.
    if (o.toCall <= t.bb && rel > 0.8) return { type: "call", why: why("call-cheap") };
    return { type: "fold", why: why("fold") };
  }

  // ---------- Reviewing your decisions ----------
  // What you knew when it was your turn (taken just before you act).
  function snapshot(t, me) {
    const p = t.players[me];
    const o = H.options(t, me);
    return {
      street: t.street, hole: p.hole.slice(), board: t.board.slice(),
      pot: H.pot(t), toCall: o.toCall, chips: p.chips, bet: p.bet,
      ranges: ranges(t, me), opponents: ranges(t, me).length,
    };
  }

  const pct = (x) => Math.round(x * 100);
  const STREET_NAME = { preflop: "Before the flop", flop: "On the flop", turn: "On the turn", river: "On the river" };

  /* Grade each decision: { snap, action } list from one hand. Returns a list of
     { street, what, verdict: "good" | "ok" | "mistake", why, equity, needed }. */
  function review(decisions, random, sims) {
    return decisions.map(({ snap, action }) => {
      const eq = equity(snap.hole, snap.board, snap.ranges, sims || 3000, random);
      const needed = snap.toCall ? snap.toCall / (snap.pot + snap.toCall) : 0;
      const fair = 1 / (snap.opponents + 1);
      const chances = `about ${pct(eq)}% to win against ${Cards.plural(snap.opponents, "player")}`;
      const need = `you needed ${pct(needed)}% to make calling ${snap.toCall} pay off`;
      let verdict = "good", why = "";
      const a = action.type;
      const what = a === "fold" ? "You folded" : a === "check" ? "You checked" : a === "call" ? `You called ${snap.toCall}`
        : `You ${a === "bet" ? "bet" : "raised to"} ${action.to}${action.allIn ? " (all in)" : ""}`;
      if (a === "fold") {
        if (snap.toCall === 0) { verdict = "mistake"; why = "Folding when you could check for free gives up the hand for nothing."; }
        else if (eq > needed + 0.08) { verdict = "mistake"; why = `Folding gave up a good price: you had ${chances}, and ${need}.`; }
        else if (eq > needed) { verdict = "ok"; why = `A close fold: you had ${chances}, and ${need}.`; }
        else why = `Good fold: you had ${chances}, but ${need}.`;
      } else if (a === "call") {
        if (eq < needed - 0.08) { verdict = "mistake"; why = `Calling cost you over time: you had ${chances}, but ${need}.`; }
        else if (eq < needed) { verdict = "ok"; why = `A slightly loose call: you had ${chances}, and ${need}.`; }
        else if (eq > fair * 1.8 && eq > 0.55) { verdict = "ok"; why = `A fine call, but with ${chances} you could have raised to win more.`; }
        else why = `Good call: you had ${chances}, and ${need}.`;
      } else if (a === "check") {
        if (eq > fair * 1.8 && eq > 0.6) { verdict = "ok"; why = `You had a strong hand (${chances}). Betting would have made the others pay to keep playing.`; }
        else why = `Checking was fine with ${chances}.`;
      } else {
        // bet or raise
        const allInCall = action.allIn && snap.toCall >= snap.chips;
        if (allInCall && eq < needed - 0.08) { verdict = "mistake"; why = `Going all in here was too loose: you had ${chances}, and ${need}.`; }
        else if (eq >= fair * 1.4) why = `Good ${a === "bet" ? "bet" : "raise"}: you had ${chances}, so making them pay was right.`;
        else if (snap.street === "river" || eq >= fair) { verdict = "ok"; why = `A bluff or thin bet: you had ${chances}. It only works if they fold often enough.`; }
        else if (snap.toCall > 0 && eq < needed - 0.05) { verdict = "mistake"; why = `Raising with a weak hand: you had ${chances}, and even calling needed ${pct(needed)}%. Against ${Cards.plural(snap.opponents, "player")}, someone usually has you beaten.`; }
        else { verdict = "ok"; why = `A semi-bluff: you had ${chances}. Risky against several players, but it can win if they fold.`; }
      }
      // With several players in, the chance is against all of them at once: say what it
      // would be against just one, so the drop isn't a mystery.
      let eqOne = null;
      if (snap.opponents > 1 && snap.toCall > 0 && (a === "call" || a === "fold")) {
        eqOne = equity(snap.hole, snap.board, [Math.max(...snap.ranges)], sims || 3000, random);
        if (eqOne > eq + 0.05) {
          why += ` You had to beat all ${snap.opponents}: against just one of them you'd have had about ${pct(eqOne)}%, but each extra player is another chance that someone holds a better hand.`;
        }
      }
      return { street: snap.street, streetName: STREET_NAME[snap.street], what, verdict, why, equity: eq, equityOne: eqOne, needed };
    });
  }

  // One sentence on the whole hand.
  function summary(graded, lost) {
    const mistakes = graded.filter((g) => g.verdict === "mistake").length;
    if (!graded.length) return "You didn't make any decisions this hand.";
    if (mistakes === 0) return lost
      ? "You played this hand well. Sometimes the cards just go against you."
      : "No mistakes this hand.";
    return `${Cards.plural(mistakes, "decision")} to look at again.`;
  }

  const api = { chen, chenSteps, equity, ranges, STYLES, decide, snapshot, review, summary };
  if (isNode) module.exports = api;
  else root.HoldemAI = api;
})(this);
