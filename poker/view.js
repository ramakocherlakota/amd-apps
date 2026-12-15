/* What one seat at the table is allowed to see.

   The full game (engine.js's table) holds secrets: the deck, everyone's cards and the
   computer players' reasoning. A view has the same shape as the table, so the rules
   helpers (Holdem.options, Holdem.pot, HoldemAI.ranges...) work on it unchanged, but
   with the secrets taken out:
   - no deck;
   - other players' cards only once they're shown at the end of a hand;
   - the computer players' reasoning only for players whose cards were shown.
   The screen only ever sees views, whether the game runs on this device or on a server.
   Works in the browser (window.HoldemView) and in Node (require). */
(function (root) {
  "use strict";

  const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

  function shownSet(t) {
    return new Set(t.street === "done" && t.result ? t.result.shown : []);
  }

  // Only what everyone may know about a showdown: the hands that were shown.
  function publicEvals(evals, shown) {
    if (!evals) return evals;
    const out = {};
    for (const k of Object.keys(evals)) if (shown.has(Number(k))) out[k] = evals[k];
    return out;
  }

  /* seat: whose view. extra.aiLog: the computer players' moves with their reasoning
     (kept by whoever runs the game, never by the engine). */
  function view(t, seat, extra) {
    const shown = shownSet(t);
    const done = t.street === "done";
    const aiLog = (extra && extra.aiLog) || [];
    const v = {
      me: seat,
      stack: t.stack, sb: t.sb, bb: t.bb,
      handNo: t.handNo, street: t.street,
      button: t.button, sbSeat: t.sbSeat, bbSeat: t.bbSeat, toAct: t.toAct,
      currentBet: t.currentBet, minRaise: t.minRaise, lastRaiser: t.lastRaiser,
      board: (t.board || []).slice(),
      players: t.players.map((p, i) => ({
        name: p.name, style: p.style, chips: p.chips, rebuys: p.rebuys,
        inHand: p.inHand, folded: p.folded, allIn: p.allIn, bet: p.bet, total: p.total, acted: p.acted,
        last: p.last || null,
        hole: (i === seat || shown.has(i)) && p.hole ? p.hole.slice() : [],
      })),
      history: t.history || [],
      result: t.result ? Object.assign({}, t.result, { evals: publicEvals(t.result.evals, shown) }) : null,
      reasons: done ? aiLog.filter((m) => shown.has(m.player)) : [],
    };
    return copy(v);   // plain data: nothing shared with the real table
  }

  // The events of one move, as this seat may hear them.
  function events(list, t) {
    const shown = shownSet(t);
    return copy(list.map((e) => (e.type === "showdown" ? Object.assign({}, e, { evals: publicEvals(e.evals, shown) }) : e)));
  }

  const api = { view, events };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HoldemView = api;
})(this);
