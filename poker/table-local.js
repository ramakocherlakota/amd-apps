/* The offline table: the whole game runs on this device, against computer players.

   It owns the real game (engine.js's table, with the deck and everyone's cards) and
   the computer players (ai.js), and saves them in this browser. The screen never sees
   the real game: after every move it gets a "frame", { view, events }, where the view
   is only what your seat may see (view.js). When you act, the computer players then
   play up to your next turn and each of their moves becomes its own frame; the screen
   plays the frames back at a comfortable pace. A table on a server will send the
   same frames.

   Usage: const table = LocalTable.create({ load, save, opponents, onFrames });
          table.hasGame(), table.newGame({ opponents: n }), table.nextHand(),
          table.act({ type: "fold" | "check" | "call" | "raise", to }), table.current()
   Works in the browser (window.LocalTable) and in Node (require). */
(function (root) {
  "use strict";
  const isNode = typeof module !== "undefined" && module.exports;
  const H = isNode ? require("./engine.js") : root.Holdem;
  const AI = isNode ? require("./ai.js") : root.HoldemAI;
  const V = isNode ? require("./view.js") : root.HoldemView;

  const SEAT = 0;           // on this device you always sit in seat 0

  function create(opts) {
    const load = opts.load || (() => null);
    const save = opts.save || (() => {});
    const onFrames = opts.onFrames || (() => {});
    const roster = opts.opponents;
    const random = opts.random;             // tests can make the game repeatable
    let st = load("table", null);           // { t: the real game, aiLog: the computer players' reasoning }

    const persist = () => save("table", st);
    const frame = () => ({ view: V.view(st.t, SEAT, { aiLog: st.aiLog }), events: V.events(st.t.events.splice(0), st.t) });

    // The computer players move until it's your turn or the hand is over, one frame each.
    function others(frames) {
      const t = st.t;
      while (t.street !== "done" && t.toAct >= 0 && t.toAct !== SEAT) {
        const i = t.toAct;
        const street = t.street;
        const d = AI.decide(t, i, random);
        H.act(t, i, d);
        const rec = t.history[t.history.length - 1];
        st.aiLog.push({ player: i, street, type: rec.type, to: rec.to, amount: rec.amount, allIn: rec.allIn, why: d.why });
        frames.push(frame());
      }
    }
    function send(frames) {
      persist();
      onFrames(frames);
      return frames;
    }

    return {
      seat: SEAT,
      hasGame: () => !!(st && st.t && st.t.players),
      // The latest view, for drawing the screen after a reload.
      current: () => (st && st.t ? V.view(st.t, SEAT, { aiLog: st.aiLog }) : null),
      newGame(o) {
        const n = Math.max(1, Math.min(roster.length, Number(o && o.opponents) || 3));
        st = { t: H.newTable([{ name: "You", style: null }].concat(roster.slice(0, n))), aiLog: [] };
        return this.nextHand();
      },
      nextHand() {
        if (st.t.street !== "done" && st.t.street !== "waiting") return send([]);
        H.startHand(st.t, random);
        st.aiLog = [];
        const frames = [frame()];
        others(frames);
        return send(frames);
      },
      act(action) {
        const t = st.t;
        if (t.street === "done" || t.toAct !== SEAT) return send([]);
        H.act(t, SEAT, action);
        const frames = [frame()];
        others(frames);
        return send(frames);
      },
    };
  }

  const api = { create };
  if (isNode) module.exports = api;
  else root.LocalTable = api;
})(this);
