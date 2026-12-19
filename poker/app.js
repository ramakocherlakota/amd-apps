/* No-limit Texas Hold'em against computer players, built for low vision.
   This file is the screen only. It never touches the real game: a table
   (table-local.js, offline against the computer) runs the game and sends "frames",
   { view, events }, where the view is only what your seat may see (view.js). Frames
   are played back one move at a time. Playing with friends, the table is on a server
   (table-remote.js, server/poker) and sends the same frames. Rules are in engine.js, the computer players
   and the hand review in ai.js, exact counts in math.js, shared pieces (speech,
   cards, panels, settings) in ../shared. Progress is kept in localStorage. */
(function () {
  "use strict";
  const H = window.Holdem;
  const AI = window.HoldemAI;
  const MX = window.HoldemMath;
  const Cards = window.Cards;
  const ui = window.CardUI.create({ prefix: "poker.v1.", defaults: { opponents: 3, pace: "normal" } });
  const { settings, load, save, speak, stopSpeech, cardEl, showZoom, openPanel, closePanels } = ui;

  let ME = 0;                      // your seat: comes with each view
  // "local": against the computer on this device. "online": a table with friends, on the server.
  let mode = load("mode", "local");
  const SERVER = new URLSearchParams(location.search).get("server") || window.POKER_SERVER || "";
  let lobby = null;                // online: who's at the table
  let waitingNext = false;         // online: you pressed Next hand, others haven't yet
  const OPPONENTS = [
    { name: "Rose", style: "careful" }, { name: "Hank", style: "bluffer" }, { name: "Mae", style: "solid" },
    { name: "Ozzie", style: "wild" }, { name: "Lou", style: "loose" },
  ];
  const PACE = { slow: 2300, normal: 1400, fast: 700 };
  const stats = Object.assign({ hands: 0, won: 0, net: 0 }, load("stats", {}));
  /* What the screen keeps: shown (the view on screen now), queue (frames still to play),
     msg, decisions (your moves this hand, for the review), startChips, lastNet... */
  let game = null;
  let table = null;
  let playTimer = null;
  let speechUntil = 0;             // roughly when the current announcement finishes
  let raiseTo = 0;

  const $ = (id) => document.getElementById(id);
  const t = () => game.shown;
  const name = Cards.cardName;
  const short = Cards.shortName;
  const list = Cards.list;
  const plural = Cards.plural;
  const fmt = (n) => n.toLocaleString("en-US");
  const screenKey = () => (mode === "online" ? "screen-online" : "screen");
  const persist = () => save(screenKey(), game);
  const freshScreen = () => ({ shown: null, queue: [], msg: "", decisions: [], startChips: 0 });
  const who = (i) => (i === ME ? "You" : t().players[i].name);
  const narrow = () => window.innerWidth < 600;
  const infoShown = () => (settings.showInfo === null ? !narrow() : settings.showInfo);

  function say(text) {
    if (!settings.autoSpeak || settings.silent || !text) return;
    speak(text);
    const rate = Number(settings.rate) || 0.85;
    const pieces = text.split(/[|.!?]/).filter((x) => x.trim()).length;
    speechUntil = Date.now() + (text.length * 62 + pieces * 330) / rate;
  }
  // Things you asked for: spoken normally, shown in the message box when silent.
  function tell(text) {
    if (settings.silent) setMessage(text.replace(/\s*\|\s*/g, " "));
    else speak(text);
  }

  // ---------- The flow of a hand ----------
  function newTable() {
    stopPlayback();
    hideOutcome();
    game.queue = [];
    closePanels();
    table.newGame({ opponents: Number(settings.opponents) || 3 });
  }

  function nextHand() {
    if (game.queue.length || t().street !== "done") return;
    hideOutcome();
    closePanels();
    if (mode === "online") { waitingNext = true; render(); }
    table.nextHand();
  }

  let pendingSnap = null;          // what you knew when you acted, for the review
  function heroAct(action) {
    if (game.queue.length || t().toAct !== ME || t().street === "done") return;
    if (mode === "online" && pendingSnap) return;       // already sent; waiting for the server
    pendingSnap = AI.snapshot(t(), ME);
    table.act(action);
  }

  // ---------- Playing frames back, one move at a time ----------
  let playDelay = null;            // tests can make the others play instantly
  function onFrames(frames, o) {
    if (!frames.length) return;
    if (o && o.reset) {
      // The table as it is now (after reconnecting): show it, no playback.
      stopPlayback();
      game.queue = [];
      const first = !game.shown;
      game.shown = frames[frames.length - 1].view;
      ME = game.shown.me;
      if (first) game.decisions = [];
      if (first || game.shown.street !== "done") hideOutcome();
      closeLobbyIfPlaying();
      render();
      persist();
      return;
    }
    closeLobbyIfPlaying();
    game.queue.push(...frames);
    persist();
    if (!playTimer) playNext();
  }
  function playNext() {
    playTimer = null;
    const f = game.queue.shift();
    if (!f) return;
    showFrame(f);
    if (game.queue.length) {
      const wait = Math.max(PACE[settings.pace] || 1400, speechUntil - Date.now() + 250);
      playTimer = setTimeout(playNext, playDelay === null ? wait : playDelay);
    }
  }
  function stopPlayback() {
    clearTimeout(playTimer);
    playTimer = null;
  }

  // Put one frame on screen: remember your moves, say what happened, prompt you.
  function showFrame(f) {
    game.shown = f.view;
    ME = f.view.me;
    for (const e of f.events) {
      if (e.type === "hand") {
        waitingNext = false;
        const me = f.view.players[ME];
        game.decisions = [];
        game.startChips = me.chips + me.total;      // before the blinds
      } else if (e.type === "action" && e.player === ME && pendingSnap) {
        game.decisions.push({ snap: pendingSnap, action: { type: e.action, to: e.to, amount: e.amount, allIn: e.allIn } });
        pendingSnap = null;
      }
    }
    afterMove(f.events);
  }

  // After anyone moves: say what happened, and prompt you if it's your turn.
  function afterMove(events) {
    const told = narrate(events);
    let prompt = "", promptSay = "";
    const tb = t();
    if (tb.street !== "done" && tb.toAct === ME) {
      const o = H.options(tb, ME);
      if (bbOption(tb)) {
        prompt = " Your turn. Nobody raised your big blind, so you can check to see the flop for free, or raise.";
        promptSay = " | Your turn. Nobody raised your big blind. | You can check, to see the flop without paying more, or raise.";
      } else if (o.canCheck) {
        prompt = " Your turn. Nobody has bet: check to bet nothing, or bet.";
        promptSay = " | Your turn. Nobody has bet. | You can check, which means bet nothing, or you can bet.";
      } else {
        const mine = tb.players[ME].bet;
        prompt = mine ? ` Your turn: the bet is ${fmt(tb.currentBet)} and you have ${fmt(mine)} in, so ${fmt(o.toCall)} more to call.`
          : ` Your turn: ${fmt(o.toCall)} to call.`;
        promptSay = mine ? ` | Your turn. The bet is ${tb.currentBet}, and you already have ${mine} in, | so it's ${o.toCall} more to call.`
          : ` | Your turn. ${o.toCall} to call.`;
      }
    }
    setMessage((told.show + prompt).trim());
    if (tb.street === "done") handOver();
    render();
    // The result, big, once per hand.
    if (tb.street === "done" && tb.result && game.outcomeFor !== tb.handNo) {
      game.outcomeFor = tb.handNo;
      showOutcome();
    }
    persist();
    say(told.say + promptSay);
  }

  // ---------- The result of a hand, in a big box ----------
  function outcomeParts() {
    const tb = t();
    const res = tb.result;
    const main = res.pots[0];
    // Winning means taking a real pot, not just getting back a bet nobody could call.
    const iWon = res.pots.some((pt) => pt.winners.includes(ME) && (pt.eligible.length > 1 || res.uncontested));
    const mainWinners = main.winners;
    let head;
    if (mainWinners.includes(ME)) head = mainWinners.length > 1 ? `You split the pot with ${list(mainWinners.filter((w) => w !== ME).map(who))}` : "You win!";
    else head = mainWinners.length > 1 ? `${list(mainWinners.map(who))} split the pot` : `${who(mainWinners[0])} wins`;
    const w = mainWinners.includes(ME) ? ME : mainWinners[0];
    let hand = "", five = null, hole = [];
    if (res.uncontested) hand = w === ME ? "Everyone else folded." : `Everyone else folded${tb.players[ME].folded ? ", you included" : ""}.`;
    else {
      const p = tb.players[w];
      const best = H.bestFive(p.hole.concat(tb.board));
      hand = (w === ME ? "Your hand: " : `${who(w)}'s hand: `) + H.describe(best.ev);
      const cnt = {};
      for (const c of best.five) cnt[H.pr(c)] = (cnt[H.pr(c)] || 0) + 1;
      five = best.five.sort((x, y) => cnt[H.pr(y)] - cnt[H.pr(x)] || H.pr(y) - H.pr(x));
      hole = p.hole;
    }
    // Side pots, when there were any.
    const pots = res.pots.length > 1 ? res.pots.map((pt, k) => {
      const ws = pt.winners;
      // A bet nobody could match just goes back: it isn't really a pot.
      if (k > 0 && pt.eligible.length === 1) return `${fmt(pt.amount)} back to ${ws[0] === ME ? "you" : who(ws[0])}: nobody could call it`;
      const how = !res.uncontested && res.evals[ws[0]] ? ` (${H.describe(res.evals[ws[0]]).toLowerCase()})` : "";
      return `${k === 0 ? "Main pot" : "Side pot"} ${fmt(pt.amount)}: ${list(ws.map(who))}${how}`;
    }) : [];
    const net = game.lastNet || 0;
    const chips = net > 0 ? `You gained ${fmt(net)} chips.` : net < 0 ? `You lost ${fmt(-net)} chips.` : "You broke even.";
    const whose = w === ME ? "your own two cards" : `${who(w)}'s own two cards`;
    const caption = five ? `Outlined: ${five.filter((c) => hole.includes(c)).length === 2 ? whose : five.some((c) => hole.includes(c)) ? whose.replace("two cards", "card") : "none; the shared cards make the hand"}` : "";
    return { head, hand, five, hole, pots, chips, iWon, net, caption };
  }

  function showOutcome() {
    const o = outcomeParts();
    const box = $("outcome");
    box.className = "outcome " + (o.iWon ? "won" : o.net < 0 ? "lost" : "even");
    $("outcome-head").textContent = (o.iWon ? "🏆 " : "") + o.head;
    $("outcome-hand").textContent = o.hand;
    $("outcome-cards").replaceChildren(...(o.five || []).map((c) => cardWithZoom(c, o.hole.includes(c) ? "best" : "")));
    $("outcome-cards").hidden = !o.five;
    $("outcome-caption").textContent = o.caption;
    $("outcome-caption").hidden = !o.caption;
    $("outcome-pots").replaceChildren(...o.pots.map((x) => el("li", "", x)));
    $("outcome-pots").hidden = !o.pots.length;
    $("outcome-chips").textContent = o.chips;
    const review = $("btn-outcome-review");
    review.hidden = !game.decisions.length;
    review.textContent = o.net < 0 ? "What did I do wrong?" : "Review my play";
    box.hidden = false;
  }
  function hideOutcome() { $("outcome").hidden = true; }

  function handOver() {
    const tb = t();
    const me = tb.players[ME];
    const net = me.chips - game.startChips;
    if (!game.counted || game.counted !== tb.handNo) {
      game.counted = tb.handNo;
      stats.hands++;
      if ((tb.result.winnings[ME] || 0) > 0) stats.won++;
      stats.net += net;
      save("stats", stats);
    }
    game.lastNet = net;
  }

  // ---------- Words for what happened ----------
  function actionWords(i, type, amount, to, allIn) {
    const you = i === ME;
    const n = who(i);
    let w;
    if (type === "fold") w = you ? "You fold" : `${n} folds`;
    else if (type === "check") w = you ? "You check" : `${n} checks`;
    else if (type === "call") w = you ? `You call ${fmt(amount)}` : `${n} calls ${fmt(amount)}`;
    else if (type === "bet") w = you ? `You bet ${fmt(to)}` : `${n} bets ${fmt(to)}`;
    else w = you ? `You raise to ${fmt(to)}` : `${n} raises to ${fmt(to)}`;
    return w + (allIn && type !== "fold" && type !== "check" ? ", all in" : "") + ".";
  }

  function narrate(events) {
    const tb = t();
    const show = [], sayIt = [];
    const both = (s, sp) => { show.push(s); sayIt.push(sp || s); };
    const blinds = [];
    for (const e of events) {
      if (e.type === "rebuy") {
        both(e.player === ME ? `You ran out of chips, so here's a fresh ${fmt(e.chips)}.` : `${who(e.player)} buys back in for ${fmt(e.chips)}.`);
      } else if (e.type === "hand") {
        both(`Hand ${e.handNo}. ${e.button === ME ? "You have" : who(e.button) + " has"} the dealer button.`);
      } else if (e.type === "blind") {
        blinds.push(`${who(e.player)} ${e.amount}`);
        if (blinds.length === 2) {
          const yours = tb.sbSeat === ME ? " You post the small blind." : tb.bbSeat === ME ? " You post the big blind." : "";
          show.push(`Blinds: ${blinds.join(", ")}.`);
          if (yours) sayIt.push(yours.trim());
        }
      } else if (e.type === "action") {
        both(actionWords(e.player, e.action, e.amount, e.to, e.allIn));
      } else if (e.type === "street") {
        const fresh = e.street === "flop" ? e.board.slice(0, 3) : e.board.slice(-1);
        const label = { flop: "The flop", turn: "The turn", river: "The river" }[e.street];
        both(`${label}: ${fresh.map(short).join(" ")}.`, `${label}: | ${list(fresh.map(name))}.`);
      } else if (e.type === "showdown") {
        const order = tb.result.shown;
        for (const i of order) {
          const p = tb.players[i];
          const desc = H.describe(e.evals[i]);
          both(`${who(i)}: ${p.hole.map(short).join(" ")} (${desc.toLowerCase()}).`,
            `${who(i)} ${i === ME ? "have" : "has"} the ${list(p.hole.map(name))}: | ${desc.toLowerCase()}.`);
        }
        e.pots.forEach((pt, k) => {
          const label = e.pots.length === 1 ? "the pot" : k === 0 ? "the main pot" : "a side pot";
          const ws = pt.winners;
          const desc = H.describe(e.evals[ws[0]]).toLowerCase();
          if (ws.length > 1) both(`${list(ws.map(who))} split ${label}, ${fmt(pt.amount)}.`, `${list(ws.map(who))} split ${label} of ${fmt(pt.amount)} with ${desc}.`);
          else if (pt.eligible.length === 1) both(`${who(ws[0])} ${ws[0] === ME ? "get" : "gets"} ${fmt(pt.amount)} back that nobody called.`);
          else both(`${who(ws[0])} ${ws[0] === ME ? "win" : "wins"} ${label}, ${fmt(pt.amount)}.`, `${who(ws[0])} ${ws[0] === ME ? "win" : "wins"} ${label} of ${fmt(pt.amount)} with ${desc}.`);
        });
      } else if (e.type === "win") {
        const w = e.players[0];
        both(`Everyone else folded. ${w === ME ? "You win" : who(w) + " wins"} ${fmt(e.amount)}.`);
      }
    }
    return { show: show.join(" "), say: sayIt.join(" | ") };
  }

  // ---------- Your hand in words ----------
  function holeWords(hole) {
    const [a, b] = hole.map(H.pr).sort((x, y) => y - x);
    if (a === b) return `A pair of ${H.RANK_PLURAL[a]}`;
    const suited = Cards.suit(hole[0]) === Cards.suit(hole[1]);
    return `${H.RANK_WORD[a][0].toUpperCase() + H.RANK_WORD[a].slice(1)}-${H.RANK_WORD[b]}, ${suited ? "suited" : "different suits"}`;
  }
  function bestHandWords() {
    const tb = t();
    const me = tb.players[ME];
    if (!me.hole || !me.hole.length) return "";
    if (tb.board.length < 3) return holeWords(me.hole);
    return H.describe(H.evaluate(me.hole.concat(tb.board)));
  }

  // ---------- Rendering ----------
  function setMessage(text) {
    game.msg = text;
    $("message").textContent = text;
  }
  function sayMessage() { speak(Cards.speakable(game.msg)); }

  function render() {
    if (!game.shown) { $("actions").replaceChildren(actButton(mode === "online" ? "Waiting for the game to start…" : "One moment…", "info", null)); return; }
    renderTop();
    renderSeats();
    renderMiddle();
    renderMe();
    renderActions();
    $("message").textContent = game.msg;
  }

  function renderTop() {
    const me = t().players[ME];
    $("chips-text").textContent = narrow() ? `You\n${fmt(me.chips)}` : `Your chips: ${fmt(me.chips)}`;
    const shown = infoShown();
    document.documentElement.dataset.info = shown ? "shown" : "hidden";
    $("btn-info").textContent = shown ? "💬 Hide" : narrow() ? "💬 Info" : "💬 What's happening?";
  }

  function lastWords(p) {
    if (!p.last) return "";
    const { type, to, amount } = p.last;
    if (type === "fold") return "Folded";
    if (type === "check") return "Checked";
    if (type === "call") return `Called ${fmt(amount)}`;
    if (type === "bet") return `Bet ${fmt(to)}`;
    return `Raised to ${fmt(to)}`;
  }

  // The big blind's "option": before the flop, nobody raised, so the big blind may
  // check (the 20 already in covers it) or raise.
  function bbOption(tb) {
    return tb.street === "preflop" && tb.toAct === ME && tb.bbSeat === ME && H.options(tb, ME).canCheck;
  }
  // Short position labels: D (dealer button), SB (small blind), BB (big blind).
  function posTags(tb, i) {
    const tags = [];
    if (tb.button === i) tags.push("D");
    if (tb.sbSeat === i) tags.push("SB");
    if (tb.bbSeat === i) tags.push("BB");
    return tags;
  }
  function posWords(tb, i) {
    const w = [];
    if (tb.button === i) w.push("the dealer button");
    if (tb.sbSeat === i) w.push("the small blind");
    if (tb.bbSeat === i) w.push("the big blind");
    return list(w);
  }
  const ORD = ["first", "second", "third", "fourth", "fifth", "sixth"];
  const ORD_SHORT = ["1st", "2nd", "3rd", "4th", "5th", "6th"];
  // Where you are in this betting round: { place, of, before: [players who act before you] }.
  function myOrder(tb) {
    if (tb.street === "done" || tb.players[ME].folded) return null;
    const order = H.actingOrder(tb);
    const k = order.indexOf(ME);
    if (k < 0 || order.length < 2) return null;
    return { place: k, of: order.length, before: order.slice(0, k), order };
  }

  function cardWithZoom(c, cls) {
    const el = cardEl(c, cls);
    el.addEventListener("pointerdown", () => showZoom(c, el));
    el.addEventListener("click", (e) => { e.stopPropagation(); if (settings.speakCards) speak(name(c)); });
    return el;
  }
  function back() {
    const b = document.createElement("span");
    b.className = "card back";
    return b;
  }

  function renderSeats() {
    const tb = t();
    const done = tb.street === "done";
    const shownSet = new Set(done && tb.result ? tb.result.shown : []);
    const n = tb.players.length;
    const order = Array.from({ length: n - 1 }, (_, k) => (ME + 1 + k) % n);   // to your left first
    const els = order.map((i) => {
      const p = tb.players[i];
      const seat = document.createElement("button");
      seat.type = "button";
      seat.className = "seat";
      if (p.folded) seat.classList.add("folded");
      if (!done && tb.toAct === i) seat.classList.add("turn");
      if (done && tb.result && tb.result.winnings[i]) seat.classList.add("winner");
      if (shownSet.has(i)) seat.classList.add("shown");
      const cards = document.createElement("span");
      cards.className = "seat-cards";
      if (shownSet.has(i)) p.hole.forEach((c) => cards.appendChild(cardWithZoom(c)));
      else if (!p.folded) { cards.append(back(), back()); }
      const text = document.createElement("span");
      text.className = "seat-text";
      const nm = document.createElement("span"); nm.className = "seat-name"; nm.textContent = p.name;
      const sty = document.createElement("span"); sty.className = "seat-style"; sty.textContent = seatLabel(i);
      if (/Sitting out|Not connected/.test(sty.textContent)) sty.classList.add("away");
      const ch = document.createElement("span"); ch.className = "seat-chips"; ch.textContent = `${fmt(p.chips)} chips`;
      const act = document.createElement("span"); act.className = "seat-act";
      act.textContent = done && tb.result && tb.result.winnings[i] ? `Won ${fmt(tb.result.winnings[i])}`
        : p.allIn ? "All in" : (!done && tb.toAct === i) ? "Thinking…" : lastWords(p);
      text.append(nm, sty, ch, act);
      seat.append(cards, text);
      const tags = posTags(tb, i);
      if (tags.length) {
        const d = document.createElement("span"); d.className = "dealer"; d.textContent = tags.join(" "); d.setAttribute("aria-label", posWords(tb, i));
        seat.appendChild(d);
      }
      seat.addEventListener("click", () => {
        if (shownSet.has(i)) { showPlayer(i); return; }
        let state;
        if (done) state = p.folded ? "Folded this hand, so their cards stay hidden."
          : tb.result && tb.result.winnings[i] ? `Won ${fmt(tb.result.winnings[i])} without having to show their cards.`
          : "Their cards weren't shown.";
        else state = p.folded ? "Folded this hand." : p.allIn ? "All in." : lastWords(p) ? lastWords(p) + "." : "Hasn't acted yet.";
        tell(`${p.name}, ${sty.textContent}. | ${fmt(p.chips)} chips. | ${state}` + (tags.length ? ` | Has ${posWords(tb, i)}.` : ""));
      });
      return seat;
    });
    $("seats").replaceChildren(...els);
  }

  // Under a name: a computer player's style, or how a friend is doing.
  function seatLabel(i) {
    const p = t().players[i];
    if (AI.STYLES[p.style]) return AI.STYLES[p.style].label;
    const s = lobby && lobby.seats[i];
    if (!s) return "";
    if (s.away) return "Sitting out";
    if (!s.connected) return "Not connected";
    return "Friend";
  }
  const isPerson = (i) => !AI.STYLES[t().players[i].style];

  // The cards that make your hand (the pair, the two pair, the straight...), for a
  // green outline. Nothing is outlined when all you have is a high card.
  function myBestFive() {
    const tb = t();
    const me = tb.players[ME];
    if (tb.board.length < 3 || !me.hole.length || me.folded) return new Set();
    const best = H.bestFive(me.hole.concat(tb.board));
    const cat = best.ev.cat;
    if (cat === 0) return new Set();
    if ([4, 5, 6, 8].includes(cat)) return new Set(best.five);
    // pair, two pair, three or four of a kind: just the matching cards
    const count = {};
    for (const c of best.five) count[H.pr(c)] = (count[H.pr(c)] || 0) + 1;
    return new Set(best.five.filter((c) => count[H.pr(c)] >= 2));
  }

  function renderMiddle() {
    const tb = t();
    const best = myBestFive();
    const slots = [];
    for (let k = 0; k < 5; k++) {
      if (tb.board[k] !== undefined) slots.push(cardWithZoom(tb.board[k], best.has(tb.board[k]) ? "best" : ""));
      else { const s = document.createElement("span"); s.className = "slot"; slots.push(s); }
    }
    $("board").replaceChildren(...slots);
    $("pot").innerHTML = "";
    const sm = document.createElement("small");
    sm.textContent = "Pot";
    $("pot").append(sm, document.createTextNode(fmt(H.pot(tb))));
    if (tb.street !== "done" && tb.currentBet > 0) {
      const bet = document.createElement("small");
      bet.className = "pot-bet";
      bet.textContent = `Bet to match: ${fmt(tb.currentBet)}`;
      $("pot").appendChild(bet);
    }
  }

  function renderMe() {
    const tb = t();
    const me = tb.players[ME];
    const best = myBestFive();
    $("hole").replaceChildren(...me.hole.map((c) => cardWithZoom(c, best.has(c) ? "best" : "")));
    const myTags = posTags(tb, ME);
    if (myTags.length) {
      const d = document.createElement("span"); d.className = "dealer"; d.textContent = myTags.join(" ");
      d.setAttribute("aria-label", "You have " + posWords(tb, ME));
      $("hole").appendChild(d);
    }
    const words = me.folded ? "You folded this hand." : (tb.board.length >= 3 ? "Your best hand: " : "You have: ") + bestHandWords();
    $("best-hand").textContent = words + (settings.silent ? "" : "  🔊");
    const bits = [`Chips ${fmt(me.chips)}`];
    if (tb.street === "done" && tb.result && tb.result.winnings[ME]) bits.unshift(`You won ${fmt(tb.result.winnings[ME])}!`);
    if (me.bet) bits.push(`bet ${fmt(me.bet)}`);
    if (myTags.length) bits.push("You're " + posWords(tb, ME).replace("the dealer button", "the dealer"));
    const ord = myOrder(tb);
    if (ord) bits.push(`You act ${ORD_SHORT[ord.place]} of ${ord.of}`);
    $("me-status").textContent = bits.join(" · ");
    document.querySelector(".me").classList.toggle("turn", tb.street !== "done" && tb.toAct === ME);
  }

  function actButton(text, cls, onTap, aria) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "act" + (cls ? " " + cls : "");
    b.textContent = text;
    if (aria) b.setAttribute("aria-label", aria);
    if (onTap) b.addEventListener("click", onTap);
    return b;
  }

  function renderActions() {
    const tb = t();
    const a = [];
    const mySeat = mode === "online" && lobby && lobby.seats[ME];
    if (mySeat && mySeat.away) {
      a.push(actButton("I'm back", "primary", () => { table.resume(); speak("Welcome back."); }));
      a.push(actButton("You're sitting out: you check or fold until you come back", "info", null));
    } else if (tb.street === "done" && !game.queue.length && waitingNext) {
      const slow = lobby ? lobby.seats.filter((x, i) => i !== ME && x.kind === "human" && !x.ready && !x.away && x.connected).map((x) => x.name) : [];
      a.push(actButton(slow.length ? `Waiting for ${list(slow)}…` : "Dealing…", "info", null));
    } else if (tb.street === "done" && !game.queue.length) {
      a.push(actButton("Next hand", "primary", nextHand));
      if (game.decisions.length) {
        a.push(actButton(game.lastNet < 0 ? "What did I do wrong?" : "Review my play", "", showReview));
      }
    } else if (tb.toAct === ME && tb.street !== "done" && game.queue.length) {
      a.push(actButton("One moment…", "info", null));      // an earlier turn of yours, being played back
    } else if (tb.toAct === ME && tb.street !== "done") {
      const o = H.options(tb, ME);
      const me = tb.players[ME];
      if (!o.canCheck) a.push(actButton("Fold", "", () => heroAct({ type: "fold" })));
      if (o.canCheck) {
        a.push(actButton(bbOption(tb) ? "Check (see the flop)" : "Check (bet nothing)", "primary", () => heroAct({ type: "check" })));
      }
      else {
        const allIn = o.toCall >= me.chips;
        a.push(actButton(allIn ? `Call ${fmt(o.toCall)} (all in)` : `Call ${fmt(o.toCall)}`, "primary", () => heroAct({ type: "call" })));
      }
      if (o.canRaise) a.push(actButton(tb.currentBet === 0 ? "Bet…" : "Raise…", "go", openRaise));
      if (clockText()) a.push(clockButton());
    } else if (tb.toAct >= 0 && tb.street !== "done") {
      a.push(actButton(`${who(tb.toAct)} is thinking…`, "info", null));
      if (!game.queue.length && clockText() && isPerson(tb.toAct)) a.push(clockButton());
    } else {
      a.push(actButton("One moment…", "info", null));
    }
    if (mode === "online" && table && table.status !== "connected") a.unshift(actButton("📶 Reconnecting…", "info", null));
    $("actions").replaceChildren(...a);
  }

  // Online, each move has a time limit. Shown once it's under a minute.
  function secondsLeft() {
    const d = mode === "online" && table && table.deadline ? table.deadline() : null;
    if (!d || game.queue.length || !game.shown || t().street === "done") return null;
    return Math.max(0, Math.ceil((d - Date.now()) / 1000));
  }
  function clockText() {
    const s = secondsLeft();
    return s === null || s > 60 ? "" : `⏱ ${s}`;
  }
  function clockButton() {
    const s = secondsLeft();
    const b = actButton(clockText(), "info clock" + (s <= 15 ? " low" : ""), () =>
      tell(t().toAct === ME ? `${s} seconds left to move. If time runs out, you check if you can, or fold.` : `${who(t().toAct)} has ${s} seconds left.`));
    b.id = "turn-clock";
    return b;
  }
  let warned = null;
  function tickClock() {
    const el = $("turn-clock");
    const s = secondsLeft();
    if (!el) { if (s !== null && s <= 60 && !$("actions").querySelector(".clock") && game.shown && t().toAct >= 0) renderActions(); return; }
    el.textContent = clockText();
    el.classList.toggle("low", s !== null && s <= 15);
    const key = game.shown && `${t().handNo}-${t().history.length}`;
    if (s === 15 && t().toAct === ME && warned !== key) { warned = key; say("15 seconds left."); }
  }

  // ---------- Choosing a bet or raise ----------
  function raisePresets() {
    const tb = t();
    const o = H.options(tb, ME);
    const potAfterCall = H.pot(tb) + o.toCall;
    const opening = tb.currentBet === 0;
    const out = [];
    const add = (to, label) => {
      to = Math.round(to / tb.sb) * tb.sb;
      to = Math.max(o.minRaiseTo, Math.min(to, o.maxRaiseTo));
      if (!out.some((x) => x.to === to)) out.push({ to, label });
    };
    add(o.minRaiseTo, "the smallest allowed");
    if (tb.street === "preflop") add(tb.currentBet * 3, "three times the bet");
    add(tb.currentBet + potAfterCall / 2, "half the pot");
    add(tb.currentBet + potAfterCall, "the size of the pot");
    add(o.maxRaiseTo, "all in");
    out.sort((x, y) => x.to - y.to);
    return { o, opening, presets: out };
  }

  function openRaise() {
    const tb = t();
    const { o, opening, presets } = raisePresets();
    raiseTo = presets[Math.min(1, presets.length - 1)].to;
    $("raise-context").textContent = `Pot ${fmt(H.pot(tb))}. ` + (o.toCall ? `${fmt(o.toCall)} to call. ` : "") +
      `You have ${fmt(tb.players[ME].chips)} chips. ${opening ? "Bet" : "Raise to"} at least ${fmt(o.minRaiseTo)}.`;
    $("raise-presets").replaceChildren(...presets.map((pr) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "big-btn";
      b.dataset.to = String(pr.to);
      b.append(document.createTextNode(`${opening ? "Bet" : "To"} ${fmt(pr.to)}`));
      const sm = document.createElement("small");
      sm.textContent = pr.label;
      b.appendChild(sm);
      b.addEventListener("click", () => { raiseTo = pr.to; updateRaise(); speak(`${raiseTo}, ${pr.label}.`); });
      return b;
    }));
    updateRaise();
    openPanel("panel-raise");
    speak(`${opening ? "Bet" : "Raise to"} how much? | Choose an amount, then tap the button at the bottom.`);
  }
  function updateRaise() {
    const { o, opening } = raisePresets();
    raiseTo = Math.max(o.minRaiseTo, Math.min(raiseTo, o.maxRaiseTo));
    $("raise-amount").textContent = fmt(raiseTo);
    const allIn = raiseTo === o.maxRaiseTo;
    $("btn-raise-go").textContent = `${opening ? "Bet" : "Raise to"} ${fmt(raiseTo)}${allIn ? " (all in)" : ""}`;
    for (const b of document.querySelectorAll("#raise-presets .big-btn")) b.setAttribute("aria-pressed", String(Number(b.dataset.to) === raiseTo));
  }
  function nudge(dir) {
    const tb = t();
    const step = raiseTo >= 1000 ? tb.bb * 5 : tb.bb;
    raiseTo += dir * step;
    updateRaise();
    speak(String(raiseTo));
  }

  // ---------- Hint ----------
  function hint() {
    const tb = t();
    if (tb.street === "done") { tell("The hand is over. Tap Next hand, or review how you played."); return; }
    if (tb.toAct !== ME) { tell(`It's ${who(tb.toAct)}'s turn. One moment.`); return; }
    const me = tb.players[ME];
    const o = H.options(tb, ME);
    const rg = AI.ranges(tb, ME);
    const eq = AI.equity(me.hole, tb.board, rg, 2500);
    const needed = o.toCall ? o.toCall / (H.pot(tb) + o.toCall) : 0;
    const rel = eq * (rg.length + 1);
    const chances = `You have about ${Math.round(eq * 100)}% to win against ${plural(rg.length, "player")}.`;
    let advice;
    if (o.canRaise && rel >= 1.6) advice = `${tb.currentBet === 0 ? "Bet" : "Raise"}: your hand is strong. Make them pay to keep playing.`;
    else if (o.canCheck) advice = "Check: no need to put more chips in with this hand.";
    else if (eq >= needed) advice = `Call: calling ${o.toCall} needs ${Math.round(needed * 100)}%, and your chances are better than that.`;
    else advice = `Fold: calling ${o.toCall} needs ${Math.round(needed * 100)}%, and your chances are lower than that.`;
    tell(`${advice} | ${chances}`);
  }

  // ---------- What did I do wrong? ----------
  function showReview() {
    const tb = t();
    const graded = AI.review(game.decisions, null, 3000);
    const lost = game.lastNet < 0;
    $("review-title").textContent = lost ? "What did I do wrong?" : "How did I play?";
    const outcome = game.lastNet < 0 ? `You lost ${fmt(-game.lastNet)} chips this hand.` : game.lastNet > 0 ? `You won ${fmt(game.lastNet)} chips this hand.` : "You broke even this hand.";
    const summary = `${outcome} ${AI.summary(graded, lost)}`;
    $("review-summary").textContent = summary;
    const items = graded.map((g, k) => {
      const d = game.decisions[k];
      const li = document.createElement("li");
      li.className = "review-item " + g.verdict;
      const head = document.createElement("div");
      head.className = "review-head";
      const badge = document.createElement("span");
      badge.className = "badge-v " + g.verdict;
      badge.textContent = g.verdict === "good" ? "✓ Good" : g.verdict === "ok" ? "~ OK" : "✗ Mistake";
      const what = document.createElement("span");
      what.textContent = `${g.streetName}: ${g.what}`;
      head.append(badge, what);
      const cards = document.createElement("div");
      cards.className = "review-cards";
      d.snap.hole.forEach((c) => cards.appendChild(cardWithZoom(c)));
      if (d.snap.board.length) {
        const sep = document.createElement("span"); sep.className = "sep"; cards.appendChild(sep);
        d.snap.board.forEach((c) => cards.appendChild(cardWithZoom(c)));
      }
      const why = document.createElement("p");
      why.className = "review-why";
      why.textContent = g.why;
      const mb = mathButton(() => showMath({
        who: ME, hole: d.snap.hole, board: d.snap.board, toCall: d.snap.toCall, pot: d.snap.pot,
        ranges: d.snap.ranges, what: `${g.streetName}: ${g.what}`, action: d.action.type,
      }));
      li.append(head, cards, why, mb);
      li.addEventListener("click", () => tell(`${g.streetName}. | ${g.what}. | ${g.why}`));
      return li;
    });
    $("review-list").replaceChildren(...items);
    game.reviewSpeech = [summary].concat(graded.map((g) => `${g.streetName}. | ${g.what}. | ${g.verdict === "mistake" ? "Mistake." : g.verdict === "good" ? "Good." : "OK."} | ${g.why}`)).join(" | ");
    openPanel("panel-review");
    speak(game.reviewSpeech);
  }

  // ---------- Hand rankings ----------
  const S = { s: 0, h: 1, d: 2, c: 3 };
  const card = (txt) => { const r = txt.slice(0, -1), s = txt.slice(-1); return S[s] * 13 + ({ A: 0, J: 10, Q: 11, K: 12 }[r] !== undefined ? { A: 0, J: 10, Q: 11, K: 12 }[r] : Number(r) - 1); };
  const RANKS = [
    ["Royal flush", "Ace, king, queen, jack and 10, all the same suit.", "As Ks Qs Js 10s"],
    ["Straight flush", "Five in a row, all the same suit.", "9h 8h 7h 6h 5h"],
    ["Four of a kind", "Four cards of the same number.", "9s 9h 9d 9c Ks"],
    ["Full house", "Three of one number and two of another.", "Ks Kh Kd 7c 7s"],
    ["Flush", "Any five of the same suit.", "Ad Jd 8d 6d 2d"],
    ["Straight", "Five in a row, any suits. An ace can be high or low.", "10s 9h 8d 7c 6s"],
    ["Three of a kind", "Three cards of the same number.", "Qs Qh Qd 7c 2s"],
    ["Two pair", "Two different pairs.", "Ks Kh 7d 7c 2s"],
    ["One pair", "Two cards of the same number.", "As Ah 9d 6c 3s"],
    ["High card", "None of the above: your highest card counts.", "As Jh 8d 6c 3s"],
  ];
  function showRanks() {
    $("ranks-list").replaceChildren(...RANKS.map(([nm, desc, ex], k) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "rank-row";
      const text = document.createElement("span");
      text.className = "rank-name";
      text.textContent = `${k + 1}. ${nm}`;
      const sm = document.createElement("small");
      sm.textContent = desc;
      text.appendChild(sm);
      const cs = document.createElement("span");
      cs.className = "rank-cards";
      ex.split(" ").map(card).forEach((c) => cs.appendChild(cardWithZoom(c)));
      row.append(text, cs);
      row.addEventListener("click", () => tell(`${nm}. | ${desc}`));
      return row;
    }));
    openPanel("panel-ranks");
    say("Poker hands, from best to worst. Tap any one to hear it.");
  }

  // ---------- A player's shown cards, big, after the hand ----------
  function showPlayer(i) {
    const tb = t();
    const p = tb.players[i];
    const best = H.bestFive(p.hole.concat(tb.board));
    const desc = H.describe(best.ev);
    const won = tb.result.winnings[i] || 0;
    $("player-title").textContent = `${p.name}'s cards`;
    const big = document.createElement("div");
    big.className = "player-hole";
    p.hole.forEach((c) => big.appendChild(cardWithZoom(c)));
    const line = document.createElement("p");
    line.className = "player-best";
    line.textContent = `Best hand: ${desc}`;
    const five = document.createElement("div");
    five.className = "player-five";
    const lbl = document.createElement("p");
    lbl.className = "player-five-label";
    lbl.textContent = "The five cards that make it (theirs are outlined):";
    // Matching cards first (the pair, the trips...), then high to low.
    const cnt = {};
    for (const c of best.five) cnt[H.pr(c)] = (cnt[H.pr(c)] || 0) + 1;
    best.five.sort((x, y) => cnt[H.pr(y)] - cnt[H.pr(x)] || H.pr(y) - H.pr(x));
    best.five.forEach((c) => five.appendChild(cardWithZoom(c, p.hole.includes(c) ? "best" : "")));
    const res = document.createElement("p");
    res.className = "player-result";
    res.textContent = won ? `${p.name} won ${fmt(won)}.` : `${p.name} lost this hand.`;
    const whyBtn = document.createElement("button");
    whyBtn.type = "button";
    whyBtn.id = "btn-player-why";
    whyBtn.className = "big-btn";
    whyBtn.textContent = `Why did ${p.name} bet like that?`;
    whyBtn.addEventListener("click", () => explainPlayer(i));
    const whyBox = document.createElement("div");
    whyBox.id = "player-why";
    whyBox.className = "player-why";
    whyBox.hidden = true;
    whyBtn.hidden = isPerson(i);         // people's reasons are their own
    $("player-body").replaceChildren(big, line, lbl, five, res, whyBtn, whyBox);
    openPanel("panel-player");
    tell(`${p.name} has the ${list(p.hole.map(name))}. | Best hand: ${desc.toLowerCase()}, | using ${list(best.five.map(name))}. | ` +
      (won ? `${p.name} won ${fmt(won)}.` : `${p.name} lost this hand.`));
  }

  // Why a computer player made each move this hand, in plain words.
  function explainMove(m) {
    const p = t().players[m.player];
    const nm = p.name;
    const w = m.why || {};
    const pc = (x) => `${Math.round(x * 100)}%`;
    const against = `against ${w.n === 1 ? "one other player" : w.n + " other players"}`;
    const even = w.n ? pc(1 / (w.n + 1)) : "";
    const chance = w.eq !== undefined ? `${nm} figured about ${pc(w.eq)} to win ${against}` : "";
    const did = actionWords(m.player, m.type, m.amount, m.to, m.allIn).replace(/\.$/, "");
    let why;
    switch (w.kind) {
      case "value": why = `${chance}, well above an even share (${even}), so ${nm} bet to make the others pay to keep playing.`; break;
      case "value-big": why = `${chance}. That's a very strong hand, so ${nm} bet big.`; break;
      case "value-short": why = `${chance}, a strong hand, and had few chips left compared with the pot, so ${nm} put them all in.`; break;
      case "bluff": why = `A bluff. ${chance}, which is weak, so checking would probably lose. ${nm} ${STYLE_BLUFF[w.style] || "bet"}, hoping everyone would fold.`; break;
      case "slowplay": why = `${chance}, a strong hand, but checked to look weak and let others bet (slow-playing).`; break;
      case "check-medium": why = `${chance}: a middling hand. Good enough to hope to win at the end, not good enough to bet.`; break;
      case "check-weak": why = `${chance}: a weak hand, and ${nm} chose not to bluff this time.`; break;
      case "check-only": why = `Nobody could bet any more (someone was all in), so ${nm} checked.`; break;
      case "call-odds": why = `${chance}. Calling ${fmt(w.toCall)} to win a pot of ${fmt(w.pot + w.toCall)} needed only ${pc(w.potOdds)}, so the call was worth it.`; break;
      case "call-cheap": why = `${chance}, about an average hand, and it only cost ${fmt(w.toCall)}, so ${nm} called.`; break;
      case "fold": why = `${chance}, but calling ${fmt(w.toCall)} needed ${pc(w.potOdds)}, so ${nm} gave up.`; break;
      default: why = "";
    }
    return { did, why };
  }
  const STYLE_BLUFF = {
    bluffer: "likes to bluff, so bet anyway", wild: "bets big and bet anyway", loose: "bet anyway",
    solid: "bet anyway now and then", careful: "rarely bluffs but did here",
  };
  function explainPlayer(i) {
    const moves = (t().reasons || []).filter((m) => m.player === i && m.type !== "blind");
    const box = $("player-why");
    const nm = t().players[i].name;
    const items = [];
    const spoken = [];
    let lastSt = "";
    for (const m of moves) {
      if (m.street !== lastSt) {
        const h = document.createElement("h3");
        h.textContent = STREET_NAME[m.street];
        items.push(h);
        lastSt = m.street;
      }
      const { did, why } = explainMove(m);
      const div = document.createElement("div");
      div.className = "why-item";
      const b = document.createElement("strong");
      b.textContent = did + ".";
      const sm = document.createElement("span");
      sm.textContent = " " + why;
      div.append(b, sm);
      if (m.why && m.why.ranges) {
        const boardAt = { preflop: 0, flop: 3, turn: 4, river: 5 }[m.street];
        div.appendChild(mathButton(() => showMath({
          who: i, hole: t().players[i].hole, board: t().board.slice(0, boardAt), toCall: m.why.toCall, pot: m.why.pot,
          ranges: m.why.ranges, what: `${STREET_NAME[m.street]}: ${did}`, action: m.type,
        })));
      }
      items.push(div);
      spoken.push(`${STREET_NAME[m.street]}: ${did}. ${why}`);
    }
    if (!moves.length) {
      const d = document.createElement("p");
      d.textContent = `${nm} only posted a blind this hand.`;
      items.push(d);
    }
    const note = document.createElement("p");
    note.className = "why-note";
    note.textContent = `${nm} could only see their own cards and the shared ones, and guessed what the others held from how they bet.`;
    items.push(note);
    box.replaceChildren(...items);
    box.hidden = false;
    $("btn-player-why").hidden = true;
    box.scrollIntoView({ block: "start", behavior: "smooth" });
    tell(spoken.join(" | ") || `${nm} only posted a blind this hand.`);
  }

  // ---------- Chen score practice ----------
  const chenStats = Object.assign({ tries: 0, right: 0, streak: 0 }, load("chen", {}));
  let chenHole = null, chenMine = true;

  function showChen(practice) {
    const me = t().players[ME];
    chenMine = !practice && me.hole.length === 2;
    if (chenMine) chenHole = me.hole.slice();
    else {
      chenHole = Cards.shuffled().slice(0, 2);
    }
    $("chen-whose").textContent = chenMine ? "Your cards this hand:" : "A practice hand:";
    $("chen-cards").replaceChildren(...chenHole.map((c) => cardWithZoom(c)));
    const grid = [];
    for (let v = -1; v <= 20; v++) {
      const b = el("button", "big-btn chen-num", v < 0 ? "−" + -v : String(v));
      b.type = "button";
      b.addEventListener("click", () => checkChen(v));
      grid.push(b);
    }
    $("chen-grid").replaceChildren(...grid);
    $("chen-grid").hidden = false;
    $("chen-ask").hidden = false;
    $("chen-result").hidden = true;
    $("btn-chen-mine").hidden = chenMine || me.hole.length !== 2;
    showChenTally();
    if (!$("panel-chen").hidden) $("panel-chen").scrollTop = 0;
    else openPanel("panel-chen");
    tell(`${chenMine ? "Your cards" : "Practice hand"}: ${list(chenHole.map(name))}. | What's the Chen score? Tap a number.`);
  }

  function showChenTally() {
    $("chen-tally").textContent = chenStats.tries
      ? `So far: ${chenStats.right} right out of ${chenStats.tries}${chenStats.streak > 1 ? `, ${chenStats.streak} in a row` : ""}.`
      : "";
  }

  function checkChen(guess) {
    const { steps, score } = AI.chenSteps(chenHole);
    const right = guess === score;
    chenStats.tries++;
    if (right) { chenStats.right++; chenStats.streak++; } else chenStats.streak = 0;
    save("chen", chenStats);
    for (const b of document.querySelectorAll("#chen-grid .chen-num")) {
      const v = Number(b.textContent.replace("−", "-"));
      b.classList.toggle("answer", v === score);
      b.classList.toggle("wrong", v === guess && !right);
      b.disabled = true;
    }
    const box = $("chen-result");
    const head = el("p", "chen-verdict " + (right ? "right" : "wrong"),
      right ? `✓ Right! ${holeWords(chenHole)} scores ${half(score)}.` : `✗ Not quite: you said ${half(guess)}, but it's ${half(score)}.`);
    const tbl = el("table", "chen-steps");
    for (const st of steps) {
      const tr = el("tr");
      const ch = st.change === 0 ? "0" : (st.change > 0 ? "+" : "−") + half(Math.abs(st.change));
      tr.append(el("td", "", st.text), el("td", "num", steps[0] === st ? "" : ch), el("td", "num total", half(st.total)));
      tbl.appendChild(tr);
    }
    const rank = MX.startingRank(chenHole);
    const where = el("p", "", rank.better < 0.01 ? `${half(score)} is the lowest score there is: one of the weakest starting hands.`
      : `A score of ${half(score)} is better than ${pc(rank.better)} of the 1,326 possible starting hands.`);
    box.replaceChildren(head, tbl, where);
    box.hidden = false;
    showChenTally();
    box.scrollIntoView({ block: "start", behavior: "smooth" });
    tell(`${right ? "Right!" : `Not quite. You said ${speakHalf(guess)}, but it's ${speakHalf(score)}.`} | ` +
      steps.map((st) => `${st.text.replace(/(\d)½/g, "$1 and a half").replace(/½/g, "a half")}: ${speakHalf(st.total)}`).join(". | ") + ".");
  }
  const half = (x) => (x < 0 ? "−" : "") + (Math.abs(x) % 1 ? (Math.floor(Math.abs(x)) || "") + "½" : String(Math.abs(x)));
  const speakHalf = (x) => (x < 0 ? "minus " : "") + (Math.abs(x) % 1 ? `${Math.floor(Math.abs(x))} and a half` : String(Math.abs(x)));

  // ---------- The math: exact counts for one decision ----------
  function mathButton(onTap) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "big-btn math-btn";
    b.textContent = "🔢 Show the math";
    b.addEventListener("click", (e) => { e.stopPropagation(); onTap(); });
    return b;
  }
  const pc = (x) => `${Math.round(x * 100)}%`;
  const pc1 = (x) => { const v = x * 100; return (v > 0 && v < 1 ? v.toFixed(1) : Math.round(v)) + "%"; };
  let mathRun = 0;
  const CHEN_URL = "https://www.thepokerbank.com/strategy/basic/starting-hand-selection/chen-formula/";

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function cardRow(cards, cls) {
    const r = el("span", cls || "math-cards");
    cards.forEach((c) => r.appendChild(cardWithZoom(c)));
    return r;
  }
  function rulesWords(rules) {
    const parts = [];
    for (const r of rules) {
      if (r.kind === "ranks") {
        const names = r.ranks.map((k) => MX.RANK_NAME[k]);
        parts.push((names[0] === "ace" || names[0] === "8" ? "an " : "a ") + (names.length > 1 ? names.slice(0, -1).join(", ") + " or " + names[names.length - 1] : names[0]));
      } else if (r.kind === "pairs") parts.push("any pocket pair");
      else if (r.kind === "suit") parts.push(`any two ${MX.SUIT_WORDS[r.suit]}`);
    }
    return parts;
  }

  /* Opens the math panel on top of whatever is showing. info: who (seat), hole, board,
     toCall, pot, ranges (each opponent's minimum starting-hand score), what, action. */
  function showMath(info) {
    const run = ++mathRun;
    const you = info.who === ME;
    const nm = you ? "you" : t().players[info.who].name;
    const Nm = you ? "You" : nm;
    const your = you ? "your" : nm + "'s";
    const opps = info.ranges.length || 1;
    const rangeMin = info.ranges.length ? Math.max(...info.ranges) : -99;
    const body = $("math-body");
    const sayIt = [];
    const parts = [];
    $("math-title").textContent = "The math";
    parts.push(el("p", "math-what", info.what));
    const cardsLine = el("div", "math-hand");
    cardsLine.appendChild(cardRow(info.hole));
    if (info.board.length) { cardsLine.appendChild(el("span", "sep")); cardsLine.appendChild(cardRow(info.board)); }
    parts.push(cardsLine);

    const rep = MX.report(info.hole, info.board, { toCall: info.toCall, pot: info.pot, opponents: opps, rangeMin });
    const sec = (title) => { const d = el("section", "math-sec"); d.appendChild(el("h3", "", title)); parts.push(d); return d; };

    if (rep.street === "preflop") {
      const s1 = sec("Before the flop");
      const line = `${Nm} ${you ? "have" : "has"} ${holeWords(info.hole).toLowerCase()}. On the Chen scale, a standard way to score starting hands, that's ${rep.start.score}: better than ${pc(rep.start.better)} of the 1,326 possible starting hands.`;
      // Same sentence on screen, with "Chen scale" linked to an explanation of it.
      const para = el("p");
      const [before, after] = line.split("Chen scale");
      const link = el("a", "", "Chen scale");
      link.href = CHEN_URL;
      link.target = "_blank";
      link.rel = "noopener";
      para.append(before, link, after);
      s1.appendChild(para);
      sayIt.push(line);
    } else {
      // Right now
      const b = rep.now;
      const s1 = sec(rep.street === "river" ? "Who beats " + your + " hand" : "Who beats " + your + " hand right now");
      const intro = `${Nm} can see ${2 + info.board.length} cards, so an opponent holds one of the ${fmt(b.total)} possible pairs of the other ${52 - 2 - info.board.length}. ` +
        `${fmt(b.beat)} of them (${pc(b.beat / b.total)}) beat ${you ? "you" : nm}${rep.street === "river" ? "" : " now"}, ${fmt(b.tie)} tie, and ${fmt(b.total - b.beat - b.tie)} are worse.`;
      s1.appendChild(el("p", "", intro));
      sayIt.push(intro);
      const rw = rulesWords(b.rules);
      if (rw.length) {
        const r = `Holding any of these beats ${you ? "you" : nm}, whatever the other card: ${rw.join("; ")}.`;
        s1.appendChild(el("p", "math-rule", r));
        sayIt.push(r);
      }
      const cats = Object.entries(b.byCat).sort((x, y) => y[1] - x[1]);
      if (cats.length) {
        const tbl = el("table", "math-table");
        for (const [cat, k] of cats) {
          const tr = el("tr");
          const ex = el("td", "ex");
          for (const pair of b.examples[cat]) ex.appendChild(cardRow(pair, "math-cards tiny"));
          tr.append(el("td", "", cat), el("td", "num", fmt(k)), ex);
          tbl.appendChild(tr);
        }
        s1.appendChild(tbl);
      }
      if (b.fit) {
        const f = `${MX.rangeWords(rangeMin) === "any two cards" ? "" : ""}Counting only hands that fit how ${opps > 1 ? "the others" : you ? "your opponent" : "the opponent"} bet (${MX.rangeWords(rangeMin)}): ${fmt(b.fit.beat)} of ${fmt(b.fit.total)} (${pc(b.fit.beat / b.fit.total)}) beat ${you ? "you" : nm}.`;
        s1.appendChild(el("p", "", f));
        sayIt.push(f);
      }
      // Outs
      if (rep.outs) {
        const o = rep.outs;
        const s2 = sec(rep.street === "flop" ? "Cards that would help (outs)" : "River cards that would help (outs)");
        if (!o.count) {
          s2.appendChild(el("p", "", `No single card improves ${your} hand in a way the whole table doesn't share.`));
        } else {
          for (const [cat, cards] of Object.entries(o.groups)) {
            const row = el("div", "math-outs");
            row.appendChild(el("span", "", `${cat}: ${cards.length} card${cards.length === 1 ? "" : "s"}`));
            row.appendChild(cardRow(cards, "math-cards small"));
            s2.appendChild(row);
          }
          const chance = rep.street === "flop"
            ? `${fmt(o.count)} outs of ${o.left} unseen cards: ${pc(o.nextCard)} on the turn, and ${pc(o.byRiver)} by the river.`
            : `${fmt(o.count)} outs of ${o.left} unseen cards: ${pc(o.nextCard)} that the river is one of them.`;
          s2.appendChild(el("p", "", chance));
          sayIt.push(chance);
        }
        s2.appendChild(el("p", "math-note", "Outs count improvements to a better kind of hand. They don't guarantee a win; the full count below includes everything."));
      }
      // Exact chances
      const s3 = sec("Every possible finish, counted");
      const prog = el("p", "math-progress", "Counting…");
      s3.appendChild(prog);
      const finish = (ex) => {
        if (run !== mathRun) return;
        const r = MX.report(info.hole, info.board, { toCall: info.toCall, pot: info.pot, opponents: opps, rangeMin }, ex);
        const a = ex.all;
        const finishes = ex.runouts === 1 ? "" : ` and each of the ${fmt(ex.runouts)} ways the rest of the shared cards can come`;
        const line = `Against one opponent, counting every hand they could hold${finishes} (${fmt(a.n)} cases): ${your} hand wins ${pc1(a.win / a.n)}, ties ${pc1(a.tie / a.n)}, loses ${pc1(a.lose / a.n)}.`;
        prog.replaceWith(el("p", "", line));
        sayIt.push(`${Nm} win${you ? "" : "s"} ${pc(a.win / a.n)} against one opponent holding anything.`);
        if (ex.fit) {
          const f = `Against hands that fit the betting: wins ${pc1(ex.fit.win / ex.fit.n)}, ties ${pc1(ex.fit.tie / ex.fit.n)}, loses ${pc1(ex.fit.lose / ex.fit.n)}.`;
          s3.appendChild(el("p", "", f));
          sayIt.push(f);
        }
        if (opps > 1) {
          const m = `Against ${opps} opponents ${your} hand has to beat all of them: very roughly ${pc(r.vsAll)} (the one-opponent chance multiplied ${opps} times).`;
          s3.appendChild(el("p", "", m));
          sayIt.push(m);
        }
        decision(r.vsAll);
        tell(sayIt.join(" | "));
      };
      const g = MX.exactSteps(info.hole, info.board, rangeMin);
      const step = () => {
        if (run !== mathRun) return;
        const t0 = Date.now();
        let r = g.next();
        while (!r.done && Date.now() - t0 < 40) r = g.next();
        if (r.done) finish(r.value);
        else { prog.textContent = `Counting… ${pc(r.value)}`; setTimeout(step, 0); }
      };
      setTimeout(step, 30);
    }

    // The decision itself
    const sd = sec("The decision");
    function decision(chance) {
      const lines = [];
      if (info.toCall) {
        const needLine = `Calling cost ${fmt(info.toCall)} to win a pot of ${fmt(info.pot + info.toCall)}, so it needed to win ${pc(rep.needed)} of the time to pay off (${fmt(info.toCall)} ÷ ${fmt(info.pot + info.toCall)}).`;
        lines.push(needLine);
        if (chance !== undefined) {
          const ok = chance >= rep.needed;
          lines.push(`With about ${pc(chance)}, ${ok ? "calling was worth it" : "calling cost chips in the long run"}${info.action === "fold" ? (ok ? ", so folding gave up a good price." : ", so folding was right.") : "."}`);
        }
      } else {
        const even = 1 / (opps + 1);
        lines.push(`Nothing to call. An even share against ${opps === 1 ? "one opponent" : opps + " opponents"} is ${pc(even)}. Betting for value makes sense well above that; below it, a bet is a bluff that only works if the others fold.`);
        if (chance !== undefined) lines.push(`With about ${pc(chance)}, ${chance > even * 1.4 ? "this was a hand to bet" : chance > even * 0.8 ? "this was a middling hand: checking to see the next card is reasonable" : "this was a weak hand: check, or bluff now and then"}.`);
      }
      for (const l of lines) sd.appendChild(el("p", "", l));
      sayIt.push(...lines);
    }
    if (rep.street === "preflop") {
      // Why "better than 82% of hands" can still be a losing call: one opponent at a time,
      // then everyone still in, then hands that fit how they bet. Simulated deals, so estimates.
      const s2 = el("section", "math-sec");
      s2.appendChild(el("h3", "", "How many players are in"));
      parts.splice(parts.length - 1, 0, s2);      // before "The decision"
      const prog = el("p", "math-note", "Estimating…");
      s2.appendChild(prog);
      setTimeout(() => {
        if (run !== mathRun) return;
        const SIMS = 5000;
        const vs = [];
        for (let n = 1; n <= opps; n++) vs.push(AI.equity(info.hole, [], Array(n).fill(-99), SIMS));
        const fit = info.ranges.some((r) => r > -99) ? AI.equity(info.hole, [], info.ranges, SIMS) : null;
        const lines = [];
        const beat = you ? "you beat" : nm + " beats";
        // 1. A ranking of two cards isn't a chance of winning.
        lines.push(`Better than ${pc(rep.start.better)} of starting hands is a ranking of the two cards before any shared cards come, not a chance of winning. ` +
          `Many hands ranked higher only rank higher for what they might become, like straights and flushes; when the shared cards don't help them, a high card can still win. ` +
          `Against one random hand, ${your} cards win about ${pc(vs[0])}.`);
        // 2. Beating several players: why the chance drops, and why multiplying is only rough.
        if (opps > 1) {
          lines.push(`But to win the pot ${you ? "you have" : nm + " has"} to beat every player still in, and each one is another chance that someone holds better: ` +
            vs.map((x, k) => `against ${k + 1}, about ${pc(x)}`).join("; ") + `.`);
          const one = vs[0], all = vs[opps - 1], product = Math.pow(one, opps);
          const sum = Array(opps).fill(pc(one)).join(" × ");
          const off = all - product;
          lines.push(`Multiplying the one-player chance, ${sum}, gives about ${pc(product)}` +
            (off >= 0.02
              ? `, ${product < all * 0.75 ? "well below" : "a bit below"} the ${pc(all)} from playing it out. That's because the contests aren't independent: everyone shares the same five cards, so when they help ${you ? "you" : nm}, ${beat} everyone at once more often than multiplying assumes.`
              : off <= -0.02 ? `, a bit high next to the ${pc(all)} from playing it out, because everyone shares the same five cards, so the contests aren't independent.`
              : `, close to the ${pc(all)} from playing it out.`) +
            ` Multiplying is a rough guide.`);
          lines.push(`An even share among ${opps + 1} players is ${pc(1 / (opps + 1))}: ${pc(all)} is ${all >= 1 / (opps + 1) + 0.02 ? "better than" : all <= 1 / (opps + 1) - 0.02 ? "below" : "about"} average.`);
        }
        if (fit !== null) lines.push(`Players who bet or call usually hold better than random cards. Against hands that fit how ${opps === 1 ? "this player has" : "these players have"} played: about ${pc(fit)}.`);
        prog.remove();
        for (const l of lines) s2.appendChild(el("p", "", l));
        s2.appendChild(el("p", "math-note", `Where these numbers come from: for each one, the game deals ${fmt(SIMS)} random hands to the other players and ${fmt(SIMS)} random sets of shared cards, plays each one out, and counts how often ${beat === "you beat" ? "you win" : nm + " wins"} (a tie counts as a share). ` +
          `Before the flop there are too many ways the cards can come to count them all, so these are estimates, good to within a point or two.`));
        decision(fit !== null ? fit : vs[vs.length - 1]);
        tell(sayIt.concat(lines).join(" | "));
      }, 30);
    }
    body.replaceChildren(...parts);
    const pnl = $("panel-math");
    pnl.hidden = false;
    pnl.scrollTop = 0;
  }

  // ---------- Betting history for this hand ----------
  const STREET_NAME = { preflop: "Before the flop", flop: "After the flop", turn: "After the turn", river: "After the river" };
  function historyWords(h) {
    if (h.type === "blind") {
      const what = h.what === "small" || /small|sb/i.test(String(h.what)) ? "small" : "big";
      return h.player === ME ? `You post the ${what} blind, ${fmt(h.amount)}.` : `${who(h.player)} posts the ${what} blind, ${fmt(h.amount)}.`;
    }
    return actionWords(h.player, h.type, h.amount, h.to, h.allIn);
  }
  function showHistory() {
    const tb = t();
    const rows = [];
    const sayIt = [];
    const ord = myOrder(tb);
    // Who acts in what order this round.
    if (tb.street !== "done") {
      const order = H.actingOrder(tb);
      const box = document.createElement("div");
      box.className = "hist-order";
      const h = document.createElement("h3");
      h.textContent = `Betting order ${tb.street === "preflop" ? "before the flop" : "this round"}`;
      const ol = document.createElement("ol");
      order.forEach((i) => {
        const li = document.createElement("li");
        li.textContent = (i === ME ? "You" : who(i)) + (posTags(tb, i).length ? ` (${posTags(tb, i).join(" ")})` : "") +
          (tb.players[i].folded ? " (folded)" : tb.toAct === i ? (i === ME ? " ← your turn" : " ← to act") : "");
        if (i === ME) li.classList.add("you");
        if (tb.toAct === i) li.classList.add("now");
        ol.appendChild(li);
      });
      box.append(h, ol);
      rows.push(box);
      const names = order.map((i) => (i === ME ? "you" : who(i)));
      sayIt.push(`The betting order ${tb.street === "preflop" ? "before the flop" : "this round"} is ${list(names)}.` +
        (ord ? ` You act ${ORD[ord.place]} of ${ord.of}.` : ""));
    }
    // The actions, street by street.
    const streets = ["preflop", "flop", "turn", "river"];
    const boardAt = { preflop: 0, flop: 3, turn: 4, river: 5 };
    for (const st of streets) {
      const acts = tb.history.filter((h) => h.street === st);
      if (!acts.length && !(tb.board.length >= boardAt[st] && st !== "preflop" && tb.board.length)) continue;
      if (st !== "preflop" && tb.board.length < boardAt[st]) continue;
      const sec = document.createElement("div");
      sec.className = "hist-street";
      const head = document.createElement("h3");
      head.textContent = STREET_NAME[st];
      sec.appendChild(head);
      if (st !== "preflop") {
        const cs = document.createElement("span");
        cs.className = "hist-board";
        tb.board.slice(0, boardAt[st]).forEach((c) => cs.appendChild(cardWithZoom(c)));
        sec.appendChild(cs);
      }
      const ul = document.createElement("ul");
      const said = [];
      for (const h of acts) {
        const li = document.createElement("li");
        li.textContent = historyWords(h);
        if (h.player === ME) li.classList.add("you");
        ul.appendChild(li);
        said.push(historyWords(h));
      }
      if (!acts.length) {
        const li = document.createElement("li");
        li.textContent = "No betting yet.";
        ul.appendChild(li);
      }
      sec.appendChild(ul);
      rows.push(sec);
      const isCurrent = st === tb.street || (tb.street === "done" && st === streets.filter((x) => tb.history.some((h) => h.street === x)).pop());
      if (isCurrent && said.length) sayIt.push(`${STREET_NAME[st]}: | ${said.join(" | ")}`);
    }
    const potLine = document.createElement("p");
    potLine.className = "hist-pot";
    potLine.textContent = `Pot: ${fmt(H.pot(tb))}`;
    rows.push(potLine);
    $("history-list").replaceChildren(...rows);
    openPanel("panel-history");
    tell(sayIt.join(" | "));
  }

  // ---------- Playing with friends ----------
  function remoteTable() {
    return window.RemoteTable.create({ url: SERVER, load, save, onFrames, onLobby, onStatus, onError: onOnlineError });
  }
  // A row of number buttons, like the settings choices.
  function choiceRow(el, max, value, onPick) {
    const btns = [];
    for (let v = 0; v <= max; v++) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = String(v);
      b.setAttribute("aria-pressed", String(v === value));
      b.addEventListener("click", () => {
        for (const x of btns) x.setAttribute("aria-pressed", String(x === b));
        onPick(v);
        speak(v === 0 ? "No computer players." : v === 1 ? "1 computer player." : `${v} computer players.`);
      });
      btns.push(b);
    }
    el.replaceChildren(...btns);
  }
  const inviteLink = (code) => {
    const q = new URLSearchParams({ join: code });
    const srv = new URLSearchParams(location.search).get("server");
    if (srv) q.set("server", srv);
    return `${location.origin}${location.pathname}?${q}`;
  };

  let friendsComputers = 2;
  let pending = null;              // a table with friends being set up, before switching to it
  function showFriends(code) {
    openPanel("panel-friends");
    $("friends-off").hidden = !!SERVER;
    for (const id of ["btn-friends-create", "btn-friends-join"]) $(id).disabled = !SERVER;
    $("friends-name").value = load("myName", "");
    $("friends-code").value = code || "";
    $("friends-status").textContent = "";
    choiceRow($("friends-computers"), 4, friendsComputers, (v) => { friendsComputers = v; });
    if (code) tell(`You're invited to a table, code ${code.split("").join(" ")}. | Enter your name, then tap Join.`);
  }
  function friendsGo(kind) {
    const status = (text) => { $("friends-status").textContent = text; speak(text); };
    const nm = $("friends-name").value.trim();
    if (!nm) { status("Please enter your name first."); $("friends-name").focus(); return; }
    save("myName", nm);
    const code = $("friends-code").value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (kind === "join" && code.length !== 6) { status("The table code has 6 letters and numbers."); $("friends-code").focus(); return; }
    $("friends-status").textContent = "Connecting…";
    if (pending) pending.close();
    pending = remoteTable();
    if (kind === "create") pending.create({ name: nm, computers: friendsComputers });
    else pending.join({ code, name: nm });
  }
  // You have a seat at a friends' table: switch this screen over to it.
  function switchToOnline() {
    if (mode === "online" && table !== pending) table.leave();
    stopPlayback();
    hideOutcome();
    mode = "online";
    save("mode", mode);
    table = pending;
    pending = null;
    game = freshScreen();
    persist();
    applySettings();
  }

  let lobbyAuto = false;           // the lobby was put up by itself (not from the Menu)
  let lobbyComputers = null;
  function onLobby(lb) {
    if (pending && lb) switchToOnline();
    if (mode !== "online") return;
    lobby = lb;
    if (lb.status === "lobby") { lobbyAuto = true; showLobby(); }
    else {
      if (!$("panel-lobby").hidden) { if (lobbyAuto) closeLobbyIfPlaying(); else showLobby(); }
      if (game.shown) { renderSeats(); renderActions(); }
    }
  }
  function closeLobbyIfPlaying() {
    if (lobbyAuto && !$("panel-lobby").hidden) { $("panel-lobby").hidden = true; lobbyAuto = false; }
  }
  function showLobby() {
    const lb = lobby;
    if (!lb) return;
    if ($("panel-lobby").hidden) { openPanel("panel-lobby"); $("lobby-status").textContent = ""; }
    const waiting = lb.status === "lobby";
    const host = lb.you === lb.host;
    $("lobby-code").textContent = lb.code;
    $("lobby-link").textContent = inviteLink(lb.code);
    $("lobby-invite").hidden = !waiting;
    const items = lb.seats.map((x, i) => {
      const li = document.createElement("li");
      if (i === lb.you) li.className = "you";
      const nm = document.createElement("span");
      nm.textContent = x.name + (i === lb.you ? " (you)" : "");
      const sm = document.createElement("small");
      sm.textContent = x.kind === "computer" ? (AI.STYLES[x.style] ? `Computer, ${AI.STYLES[x.style].label.toLowerCase()}` : "Computer")
        : x.away ? "Sitting out" : !x.connected ? "Not connected" : i === lb.host ? "Started the table" : "Here";
      li.append(nm, sm);
      return li;
    });
    if (waiting) {
      if (lobbyComputers === null) lobbyComputers = lb.computers;
      lobbyComputers = Math.min(lobbyComputers, lb.maxSeats - lb.seats.length);
      const n = host ? lobbyComputers : lb.computers;
      if (n) {
        const li = document.createElement("li");
        li.textContent = n === 1 ? "+ 1 computer player" : `+ ${n} computer players`;
        items.push(li);
      }
    }
    $("lobby-seats").replaceChildren(...items);
    $("lobby-host").hidden = !host || !waiting;
    if (host && waiting) choiceRow($("lobby-computers"), lb.maxSeats - lb.seats.length, lobbyComputers, (v) => { lobbyComputers = v; showLobby(); });
    $("lobby-wait").textContent = waiting && !host ? `Waiting for ${lb.seats[lb.host].name} to start the game.` : "";
    $("btn-lobby-close").hidden = waiting;
    $("btn-lobby-leave").textContent = waiting ? "Leave this table" : "Leave the game with friends";
  }
  async function shareInvite() {
    const code = lobby.code;
    const url = inviteLink(code);
    const text = `Come play poker with me! Table code ${code}.`;
    try {
      if (navigator.share) { await navigator.share({ title: "Poker with friends", text, url }); return; }
      await navigator.clipboard.writeText(`${text} ${url}`);
      $("lobby-status").textContent = "Copied the invitation. Paste it into a message to your friends.";
      speak("Copied the invitation. Paste it into a message to your friends.");
    } catch (e) {
      if (e && e.name === "AbortError") return;
      $("lobby-status").textContent = "Copy the link above and send it to your friends.";
    }
  }
  function onStatus() {
    if (mode === "online" && game && game.shown) renderActions();
  }
  function onOnlineError(e) {
    if (pending) {
      $("friends-status").textContent = e.message;
      speak(e.message);
      pending.close();
      pending = null;
      return;
    }
    if (mode !== "online") return;
    if (!table.hasSeat()) {
      // The game is gone (everyone left long ago, or it was never there): back to the computer.
      save("notice", e.message);
      goLocal();
      return;
    }
    if (e.about === "act") pendingSnap = null;
    if (!$("panel-lobby").hidden) $("lobby-status").textContent = e.message;
    else { setMessage(e.message); render(); }
    speak(e.message);
  }
  function goLocal() {
    mode = "local";
    save("mode", mode);
    save("screen-online", null);
    const q = new URLSearchParams(location.search);
    q.delete("join");
    location.replace(location.pathname + (q.toString() ? "?" + q : ""));
  }
  function leaveOnline() {
    table.leave();
    setTimeout(goLocal, 400);
  }

  // ---------- Help and settings ----------
  const HELP = "No-limit Texas Hold'em. Each hand, everyone gets two cards of their own, face down. " +
    "Five shared cards are dealt face up in the middle: three at once (the flop), then one (the turn), " +
    "then one more (the river). Your hand is the best five cards from your two and the five shared ones. " +
    "| How a hand starts. One player has the dealer button, marked D. It moves one seat to the left each hand. " +
    "Your own D, SB or BB badge sits on your cards. " +
    "The player to the left of the dealer posts the small blind, 10 chips, marked SB. The next player posts " +
    "the big blind, 20 chips, marked BB. Blinds are forced bets, so there's always something to win. " +
    "| Who goes first. Before the flop, the player to the left of the big blind acts first, and the betting goes " +
    "around to the left, so the blinds act last. After the flop, and after the turn and river, the first player " +
    "still in the hand to the left of the dealer acts first, and the dealer acts last. With just two players, " +
    "the dealer posts the small blind and acts first before the flop, then last after it. Under your cards it " +
    "says where you are, for example: You act 3rd of 4. " +
    "| Your choices. If someone has bet, you can fold, which gives up the hand, call, which matches the bet, " +
    "or raise, which makes the bet bigger. If nobody has bet, you can check, which means bet nothing and pass " +
    "to the next player, or bet. The big blind has a special case: if nobody raised before the flop, the big " +
    "blind's 20 already matches, so the big blind can check to see the flop for free, or raise. " +
    "Bets can be any amount up to all your chips. " +
    "| What a call costs. Calling means matching the biggest bet so far this round, not the whole pot. " +
    "For example, the blinds put 10 and 20 in, so the pot is 30, but the bet to match is 20, so the next player " +
    "calls 20. The small blind already has 10 in, so it costs them 10 more. The big blind's 20 already matches. " +
    "The pot shows the bet to match. " +
    "| There's a round of betting before the flop and after each new card. If everyone else folds, the last " +
    "player wins the pot; otherwise the best hand wins at the end. Players who go all in can only win what they " +
    "matched, so extra chips form side pots. When a hand ends, a big box shows who won, with what hand, and how many chips you gained or lost; tap OK to look at the table, or the box's title to hear it again. To play at one table with friends on their own phones or computers, tap Menu, then Play with friends. Tap Chen score to practice scoring starting hands. Tap History to see the betting so far this hand and the betting order. Tap Hint for a suggestion and your chances. After a hand, tap What " +
    "did I do wrong, or Review my play, for a look at each of your decisions. Tap Hands for the list of poker " +
    "hands. Hold any card to see it big.";

  function applySettings() {
    ui.applySettings();
    $("btn-new").textContent = mode === "online" ? "Leave the game with friends" : "Start a new table";
    $("btn-friends").textContent = mode === "online" ? "👥 Your table with friends" : "👥 Play with friends";
    $("menu-stats").textContent = stats.hands
      ? `Hands played: ${fmt(stats.hands)}. You've won ${fmt(stats.won)}. Overall: ${stats.net >= 0 ? "up" : "down"} ${fmt(Math.abs(stats.net))} chips.`
      : "";
  }
  function onSettingChange(key, value) {
    render();
    if (key === "silent" && value) setMessage("Playing silently. Hints will appear here.");
    if (key === "opponents") { speak(`${value} computer players, from your next new table.`); return false; }
    return undefined;
  }

  // ---------- Wiring ----------
  function init() {
    applySettings();
    const params = new URLSearchParams(location.search);
    const joinCode = (params.get("join") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    if (mode === "online") {
      table = SERVER ? remoteTable() : null;
      if (!table || !table.hasSeat()) { if (table) table.close(); mode = "local"; save("mode", mode); }
    }
    if (mode === "online") {
      // The server sends the table as it is now; until then, show what was on screen.
      game = Object.assign(freshScreen(), load("screen-online", null) || {}, { queue: [] });
      if (game.shown) ME = game.shown.me;
      render();
    } else initLocal();
    applySettings();
    const notice = load("notice", null);
    if (notice) { save("notice", null); setMessage(notice); render(); }
    if (joinCode && !(mode === "online" && table.code === joinCode)) showFriends(joinCode);
    setInterval(tickClock, 1000);
    wire();
  }

  function initLocal() {
    const makeTable = () => window.LocalTable.create({ load, save, opponents: OPPONENTS, onFrames });
    table = makeTable();
    game = load("screen", null);
    // An earlier version kept the whole game with the screen's state: move it to the table.
    const old = load("game", null);
    if (!table.hasGame() && old && old.t && old.t.players) {
      save("table", { t: old.t, aiLog: old.aiLog || [] });
      table = makeTable();
      game = { msg: old.msg || "", decisions: old.decisions || [], startChips: old.startChips, lastNet: old.lastNet, counted: old.counted };
    }
    if (old) save("game", null);
    game = Object.assign({ shown: null, queue: [], msg: "", decisions: [], startChips: 0 }, game || {});
    if (!table.hasGame()) newTable();
    else {
      // Nothing left to play back: the screen shows the table as it is now.
      if (!game.queue.length || !game.shown) game.shown = table.current();
      ME = game.shown.me;
      render();
      if (game.queue.length) playTimer = setTimeout(playNext, 400);
    }
  }

  function wire() {
    $("btn-chips").addEventListener("click", () => {
      const tb = t();
      const others = tb.players.filter((p, i) => i !== ME).map((p) => `${p.name} ${fmt(p.chips)}`);
      tell(`You have ${fmt(tb.players[ME].chips)} chips. | ${list(others)}. | Blinds are 10 and 20.`);
    });
    $("btn-hint").addEventListener("click", hint);
    $("btn-ranks").addEventListener("click", showRanks);
    $("btn-history").addEventListener("click", showHistory);
    $("btn-outcome-next").addEventListener("click", nextHand);
    $("btn-outcome-review").addEventListener("click", () => { hideOutcome(); showReview(); });
    $("btn-outcome-ok").addEventListener("click", hideOutcome);
    $("outcome-head").addEventListener("click", () => { const o = outcomeParts(); tell(`${o.head}. | ${o.hand} | ${o.pots.join(". | ")}${o.pots.length ? ". | " : ""}${o.chips}`); });
    $("btn-chen").addEventListener("click", () => showChen(false));
    $("btn-chen-another").addEventListener("click", () => showChen(true));
    $("btn-chen-mine").addEventListener("click", () => showChen(false));
    $("btn-chen-rules").addEventListener("click", () => {
      const r = $("chen-rules");
      r.hidden = !r.hidden;
      $("btn-chen-rules").textContent = r.hidden ? "How the score works" : "Hide how it works";
      if (!r.hidden) { r.scrollIntoView({ block: "start", behavior: "smooth" }); tell(r.innerText.replace(/More about the Chen formula\./, "")); }
    });
    $("btn-math-back").addEventListener("click", () => { mathRun++; stopSpeech(); $("panel-math").hidden = true; });
    $("btn-menu").addEventListener("click", () => { applySettings(); openPanel("panel-menu"); });
    $("btn-help").addEventListener("click", () => ui.showHelp(HELP));
    $("btn-new").addEventListener("click", () => openPanel("panel-confirm"));
    $("btn-confirm-yes").addEventListener("click", () => (mode === "online" ? leaveOnline() : newTable()));
    $("btn-new").addEventListener("click", () => {
      $("confirm-text").textContent = mode === "online" ? "Leave the game with friends, and go back to playing the computer?"
        : "Start a new table? Everyone's chips go back to 1,000.";
      $("btn-confirm-yes").textContent = mode === "online" ? "Yes, leave" : "Yes, new table";
    });
    $("btn-friends").addEventListener("click", () => {
      if (mode === "online") { lobbyAuto = false; showLobby(); } else showFriends("");
    });
    $("btn-friends-create").addEventListener("click", () => friendsGo("create"));
    $("btn-friends-join").addEventListener("click", () => friendsGo("join"));
    $("friends-code").addEventListener("keydown", (e) => { if (e.key === "Enter") friendsGo("join"); });
    $("btn-lobby-share").addEventListener("click", shareInvite);
    $("btn-lobby-start").addEventListener("click", () => { $("lobby-status").textContent = "Starting…"; table.start({ computers: lobbyComputers }); });
    $("btn-lobby-leave").addEventListener("click", () => {
      if (lobby && lobby.status === "lobby") leaveOnline();
      else $("btn-new").click(), openPanel("panel-confirm");
    });
    $("btn-lobby-close").addEventListener("click", () => { $("panel-lobby").hidden = true; });
    $("btn-review-hear").addEventListener("click", () => speak(game.reviewSpeech || ""));
    $("btn-raise-cancel").addEventListener("click", () => { stopSpeech(); closePanels(); });
    $("btn-raise-less").addEventListener("click", () => nudge(-1));
    $("btn-raise-more").addEventListener("click", () => nudge(1));
    $("btn-raise-go").addEventListener("click", () => { closePanels(); heroAct({ type: "raise", to: raiseTo }); });
    $("message").addEventListener("click", sayMessage);
    $("btn-info").addEventListener("click", () => {
      settings.showInfo = !infoShown();
      save("settings", settings);
      render();
      if (settings.showInfo) sayMessage();
    });
    $("best-hand").addEventListener("click", () => {
      const tb = t();
      const me = tb.players[ME];
      tell(`${$("best-hand").textContent.replace("🔊", "").trim()} | Your cards: ${list(me.hole.map(name))}.` +
        (tb.board.length ? ` | On the table: ${list(tb.board.map(name))}.` : ""));
    });
    $("pot").addEventListener("click", showHistory);
    let wasNarrow = narrow();
    window.addEventListener("resize", () => { if (narrow() !== wasNarrow) { wasNarrow = narrow(); render(); } });
    for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => { stopSpeech(); closePanels(); });
    ui.wireChoices(onSettingChange);
    ui.initVoices($("voice-select"), $("btn-test-voice"), "Hank raises to 60. Rose folds.");
    ui.registerServiceWorker();
  }

  // Exposed for automated tests only.
  window.__poker = {
    // "t" is the view on screen (what your seat can see), never the real game.
    get game() { return Object.assign({ t: game.shown }, game); },
    setAiDelay(ms) { playDelay = ms; },
    render() { render(); },
  };

  init();
})();
