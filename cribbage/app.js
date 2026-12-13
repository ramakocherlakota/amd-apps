/* Cribbage against the computer, built for low vision.
   Rules and computer strategy are in engine.js; shared pieces (speech, cards,
   panels, settings) are in ../shared. This file is the table, turn flow, the
   counting screen and the pegboard. Progress is kept in localStorage. */
(function () {
  "use strict";
  const K = window.Cribbage;
  const Cards = window.Cards;
  const ui = window.CardUI.create({ prefix: "cribbage.v1.", defaults: { level: "medium" } });
  const { settings, load, save, speak, stopSpeech, cardEl, showZoom, openPanel, closePanels } = ui;

  const YOU = 0, CPU = 1;
  const stats = Object.assign({ games: 0, won: 0 }, load("stats", {}));
  let game = load("game", null);   // { st: engine state, msg, showing: step on screen }
  let selected = [];               // cards chosen (two for the crib, or one to play)
  let cpuTimer = null;
  let cpuDelay = 1300;             // pause before the computer moves, so you can follow along

  const $ = (id) => document.getElementById(id);
  const st = () => game.st;
  const name = Cards.cardName;
  const short = Cards.shortName;
  const list = Cards.list;
  const plural = Cards.plural;
  const persist = () => save("game", game);
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const cribOwner = () => (st().dealer === YOU ? "your" : "my");
  const scoreLine = () => `You have ${st().scores[YOU]}, I have ${st().scores[CPU]}.`;

  function speakIf(text) { if (settings.autoSpeak) speak(text); }
  // Things she asked for: spoken normally, shown in the message box when silent.
  function tell(text) {
    if (settings.silent) setMessage(text.replace(/\s*\|\s*/g, " "));
    else speak(text);
  }

  // ---------- Game flow ----------
  function newGame() {
    clearTimeout(cpuTimer);
    // The computer deals first, so you have the first count and the first look at the cards.
    game = { st: K.newGame(2, CPU), msg: "", showing: null };
    closePanels();
    startDeal();
  }

  function startDeal() {
    const s = st();
    // The computer puts its cards in the crib straight away.
    K.discard(s, CPU, K.chooseDiscard(s.hands[CPU], s.dealer === CPU, settings.level, []));
    s.events = [];
    selected = [];
    game.showing = null;
    const dealt = s.dealer === CPU ? "I dealt" : "You dealt";
    setMessage(`New deal. ${dealt}. Choose 2 cards for ${cribOwner()} crib.`);
    persist();
    render();
    speakIf(`New deal. ${dealt}. Choose 2 cards to put in ${cribOwner()} crib.`);
  }

  function putInCrib() {
    if (st().phase !== "discard" || selected.length !== 2) return;
    K.discard(st(), YOU, selected.slice());
    selected = [];
    afterAction();
  }

  function playSelected() {
    const s = st();
    if (s.phase !== "peg" || s.peg.turn !== YOU || selected.length !== 1) return;
    if (!K.legalPlays(s, YOU).includes(selected[0])) return;
    K.play(s, YOU, selected[0]);
    selected = [];
    afterAction();
  }

  function sayGo() {
    if (!K.mustGo(st(), YOU)) return;
    K.go(st(), YOU);
    afterAction();
  }

  function cpuAct() {
    const s = st();
    if (s.phase !== "peg" || s.peg.turn !== CPU) return;
    if (K.mustGo(s, CPU)) K.go(s, CPU);
    else K.play(s, CPU, K.choosePlay(s, CPU, settings.level));
    afterAction();
  }

  function scheduleCpu() {
    clearTimeout(cpuTimer);
    cpuTimer = setTimeout(cpuAct, cpuDelay);
  }

  // After any move: describe what happened, then carry on (computer's turn,
  // counting the hands, or the end of the game).
  function afterAction() {
    const s = st();
    const told = narrate(s.events.splice(0));
    let prompt = "", promptSay = "";
    if (s.phase === "peg" && s.peg.turn === YOU) {
      if (K.mustGo(s, YOU)) { prompt = " You can't play: tap Go."; promptSay = " You can't play anything without going over 31. Tap Go."; }
      else { prompt = " Your turn."; promptSay = " Your turn."; }
    }
    setMessage((told.show + prompt).trim());
    persist();
    render();
    if (s.phase === "over") { finishGame(told.say); return; }
    if (s.phase === "show") { countNextHand(told.say); return; }
    speakIf((told.say + promptSay).trim());
    if (s.phase === "peg" && s.peg.turn === CPU) scheduleCpu();
  }

  // Turn engine events into words for the screen and for speech.
  function narrate(events) {
    const show = [], say = [];
    for (const e of events) {
      if (e.type === "cut") {
        show.push(`The starter is the ${short(e.card)}.`);
        say.push(`The starter card is the ${name(e.card)}.`);
      } else if (e.type === "play") {
        const pts = K.describePeg(e.items);
        const scored = pts.length ? ` ${cap(pts.join(" and "))}.` : "";
        show.push(`${e.player === YOU ? "You" : "I"} played the ${short(e.card)}. Count ${e.count}.${scored}`);
        say.push(`${e.player === YOU ? "You played" : "I play"} the ${name(e.card)}. | ${e.count}.${scored}`);
      } else if (e.type === "score" && e.why !== "play") {
        const why = { "his heels": "his heels (the jack turned up)", go: "the go", "last card": "the last card" }[e.why];
        if (!why) continue;
        const t = `${e.player === YOU ? "You get" : "I get"} ${e.points} for ${why}.`;
        show.push(t); say.push(t);
      } else if (e.type === "go") {
        const t = e.player === YOU ? "You said go." : "Go: I can't play.";
        show.push(t); say.push(t);
      } else if (e.type === "reset") {
        show.push("The count goes back to 0.");
        say.push("The count goes back to 0.");
      } else if (e.type === "show") {
        show.push("All the cards are played. Time to count the hands.");
        say.push("All the cards are played. Time to count the hands.");
      }
    }
    return { show: show.join(" "), say: say.join(" | ") };
  }

  // ---------- Counting the hands ----------
  function showTitle(step) {
    if (step.kind === "crib") return step.player === YOU ? "Your crib" : "My crib";
    return step.player === YOU ? "Your hand" : "My hand";
  }

  function countNextHand(lead) {
    const s = st();
    const step = K.countNext(s);
    if (!step) return;
    s.events = [];
    game.showing = step;
    persist();
    render();
    showStep(step, true, lead);
  }

  function stepSpeech(step) {
    const parts = K.countAloud(step.result);
    const title = showTitle(step);
    if (!parts.length) return `${title}: no points.`;
    return `${title}. | ${parts.join(". | ")}. | That's ${plural(step.result.total, "point")}.`;
  }

  function showStep(step, announce, lead) {
    const s = st();
    $("show-title").textContent = `${showTitle(step)}: ${plural(step.result.total, "point")}`;
    const cards = $("show-cards");
    const els = step.cards.slice().sort(Cards.byRank).map((c) => {
      const el = cardEl(c);
      el.addEventListener("pointerdown", () => showZoom(c, el));
      el.addEventListener("click", () => { if (settings.speakCards) speak(name(c)); });
      return el;
    });
    const wrap = document.createElement("div");
    wrap.className = "starter-wrap";
    const st1 = cardEl(s.starter, "starter");
    st1.addEventListener("pointerdown", () => showZoom(s.starter, st1));
    st1.addEventListener("click", () => { if (settings.speakCards) speak(`The starter, the ${name(s.starter)}.`); });
    const lab = document.createElement("span");
    lab.textContent = "Starter";
    wrap.append(st1, lab);
    cards.replaceChildren(...els, wrap);

    const items = $("show-items");
    let running = 0;
    const lis = step.result.items.map((it) => {
      running += it.points;
      const li = document.createElement("li");
      // Show the actual cards, so a double run's two runs are visibly different.
      const shown = it.cards.slice().sort(Cards.byRank).map(short);
      let what;
      if (it.kind === "fifteen") what = `Fifteen ${running}: ${shown.join(" + ")}`;
      else if (it.kind === "run") what = `A run of ${it.cards.length}: ${shown.join(" ")}`;
      else if (it.kind === "pair") what = `${cap(K.describeItem(it))}: ${shown.join(" ")}`;
      else what = cap(K.describeItem(it));
      li.textContent = what + " ";
      if (it.kind !== "fifteen") {
        const pts = document.createElement("span");
        pts.className = "pts";
        pts.textContent = `(${it.points}, total ${running})`;
        li.appendChild(pts);
      }
      return li;
    });
    if (!lis.length) {
      const li = document.createElement("li");
      li.className = "none";
      li.textContent = "Nothing to count. (Cribbage players call that a nineteen.)";
      lis.push(li);
    }
    items.replaceChildren(...lis);
    $("show-total").textContent = `Score: you ${s.scores[YOU]}, me ${s.scores[CPU]}.`;

    const next = $("btn-show-next");
    if (s.phase === "over") next.textContent = "See the result";
    else if (K.showDone(s)) next.textContent = "Next deal";
    else {
      const upcoming = s.show.steps[s.show.next];
      next.textContent = `Next: ${showTitle(upcoming).replace(/^Your/, "your").replace(/^My/, "my")}`;
    }
    openPanel("panel-show");
    if (announce) {
      const pre = lead ? lead + " | " : "";
      const over = s.phase === "over" ? "" : ` | ${scoreLine()}`;
      speakIf(pre + stepSpeech(step) + over);
    }
  }

  function showNext() {
    const s = st();
    stopSpeech();
    if (s.phase === "over") { finishGame(""); return; }
    if (K.showDone(s)) {
      K.nextDeal(s);
      closePanels();
      startDeal();
      return;
    }
    countNextHand("");
  }

  // ---------- End of the game ----------
  function finishGame(lead) {
    clearTimeout(cpuTimer);
    const s = st();
    const won = s.winner === YOU;
    const loser = s.scores[won ? CPU : YOU];
    if (!game.counted) {
      game.counted = true;
      stats.games++;
      if (won) stats.won++;
      save("stats", stats);
      persist();
    }
    let skunk = "";
    if (loser < 61) skunk = ` That's a double skunk: ${won ? "I" : "you"} didn't even reach 61!`;
    else if (loser < 91) skunk = ` That's a skunk: ${won ? "I" : "you"} didn't reach 91.`;
    $("result-title").textContent = won ? "You won the game!" : "I won the game";
    const summary = `Final score: you ${s.scores[YOU]}, me ${s.scores[CPU]}.${skunk}`;
    $("result-summary").textContent = summary;
    render();
    openPanel("panel-result");
    speak((lead ? lead + " | " : "") + (won ? "You won the game! | " : "I won the game. | ") + summary);
  }

  // ---------- Hints ----------
  function hint() {
    const s = st();
    if (s.phase === "discard") {
      const out = K.chooseDiscard(s.hands[YOU], s.dealer === YOU, "medium", []);
      selected = out.slice();
      render();
      const keep = s.hands[YOU].filter((c) => !out.includes(c));
      const known = new Set(s.hands[YOU]);
      let total = 0, count = 0;
      for (let c = 0; c < 52; c++) if (!known.has(c)) { total += K.scoreHand(keep, c, false).total; count++; }
      tell(`Put the ${name(out[0])} and the ${name(out[1])} in ${cribOwner()} crib. | ` +
        `Keeping the ${list(keep.slice().sort(Cards.byRank).map(name))} scores about ${Math.round(total / count)} points on average, ` +
        `once the starter is turned. | I've chosen them for you. Tap Put in crib if you agree.`);
      return;
    }
    if (s.phase === "peg" && s.peg.turn === YOU) {
      if (K.mustGo(s, YOU)) { tell("You can't play anything without going over 31. Tap Go."); return; }
      const c = K.choosePlay(s, YOU, "medium");
      selected = [c];
      render();
      const pts = K.pegPoints(s.peg.seq.concat([c]));
      const why = pts.points ? `: ${K.describePeg(pts.items).join(" and ")}` : "";
      tell(`Play the ${name(c)}${why}. | The count would be ${pts.count}. | I've chosen it for you. Tap Play if you agree.`);
      return;
    }
    if (s.phase === "peg") { tell("It's my turn. One moment."); return; }
    if (s.phase === "show") { tell("Tap Next to keep counting the hands."); return; }
    tell("The game is over. Tap New game to play again.");
  }

  // ---------- Tapping cards ----------
  function tapCard(c) {
    const s = st();
    if (s.phase === "discard") {
      const i = selected.indexOf(c);
      if (i >= 0) selected.splice(i, 1);
      else { selected.push(c); if (selected.length > 2) selected.shift(); }
      render();
      if (settings.speakCards) {
        speak(i >= 0 ? `${name(c)}, put back.` : selected.length === 2
          ? `${name(c)}. | That's 2 cards chosen. Tap Put in crib.`
          : `${name(c)}, chosen for ${cribOwner()} crib. Choose one more.`);
      }
      return;
    }
    if (s.phase === "peg" && s.peg.turn === YOU) {
      if (!K.legalPlays(s, YOU).includes(c)) {
        if (settings.speakCards) speak(`${name(c)}. | That would take the count over 31.`);
        return;
      }
      selected = [c];
      render();
      if (settings.speakCards) {
        const pts = K.pegPoints(s.peg.seq.concat([c]));
        const why = pts.points ? ` | It scores ${K.describePeg(pts.items).join(" and ")}.` : "";
        speak(`${name(c)}. | The count would be ${pts.count}.${why} | Tap Play.`);
      }
      return;
    }
    if (settings.speakCards) speak(name(c));
  }

  // ---------- Rendering ----------
  const narrow = () => window.innerWidth < 600;
  const infoShown = () => (settings.showInfo === null ? !narrow() : settings.showInfo);

  function setMessage(text) {
    game.msg = text;
    $("message").textContent = text;
  }
  function sayMessage() { speak(Cards.speakable(game.msg)); }

  function render() {
    renderTop();
    renderPiles();
    renderPeg();
    renderHand();
    renderActions();
    $("message").textContent = game.msg;
  }

  function renderTop() {
    const s = st();
    $("score-text").textContent = narrow()
      ? `You ${s.scores[YOU]}\nMe ${s.scores[CPU]}`
      : `You ${s.scores[YOU]} · Me ${s.scores[CPU]}`;
    const shown = infoShown();
    document.documentElement.dataset.info = shown ? "shown" : "hidden";
    $("btn-info").textContent = shown ? "💬 Hide messages" : "💬 What's happening?";
  }

  function backStack(n) {
    const stack = document.createElement("span");
    stack.className = "stack";
    const back = document.createElement("span");
    back.className = "card back";
    stack.appendChild(back);
    if (n !== null) {
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = String(n);
      stack.appendChild(b);
    }
    return stack;
  }
  function label(text) {
    const l = document.createElement("span");
    l.className = "pile-label";
    l.textContent = text;
    return l;
  }

  function cpuCardCount() {
    const s = st();
    if (s.phase === "discard") return s.hands[CPU].length;
    if (s.phase === "peg") return s.peg.left[CPU].length;
    return 0;
  }

  function renderPiles() {
    const s = st();
    const starter = $("pile-starter");
    if (s.starter !== null) {
      const face = cardEl(s.starter, "starter");
      face.tabIndex = -1;
      const span = document.createElement("span");
      span.className = face.className;
      span.append(...face.childNodes);
      starter.replaceChildren(span, label("Starter"));
      starter.setAttribute("aria-label", `Starter: ${name(s.starter)}`);
    } else {
      starter.replaceChildren(backStack(null), label("Deck"));
      starter.setAttribute("aria-label", "Deck: the starter is turned after the crib is made");
    }
    $("pile-crib").replaceChildren(backStack(s.crib.length), label(`${s.dealer === YOU ? "Your" : "My"} crib`));
    $("pile-cpu").replaceChildren(backStack(cpuCardCount()), label("My cards"));
  }

  function renderPeg() {
    const s = st();
    const area = $("peg-area");
    area.hidden = s.phase !== "peg";
    if (s.phase !== "peg") return;
    $("count").innerHTML = "";
    const small = document.createElement("small");
    small.textContent = "Count";
    $("count").append(small, document.createTextNode(String(s.peg.count)));
    const seq = $("peg-seq");
    // Cards in the current count, oldest first, each marked with who played it.
    const inCount = s.peg.played.slice(s.peg.played.length - s.peg.seq.length);
    if (!inCount.length) {
      const e = document.createElement("span");
      e.className = "peg-empty";
      e.textContent = s.peg.played.length ? "New count: lead any card" : "No cards played yet";
      seq.replaceChildren(e);
      return;
    }
    seq.replaceChildren(...inCount.map((pl) => {
      const wrap = document.createElement("div");
      wrap.className = "peg-card" + (pl.player === CPU ? " mine" : "");
      const el = cardEl(pl.card);
      el.addEventListener("pointerdown", () => showZoom(pl.card, el));
      el.addEventListener("click", () => {
        if (settings.speakCards) speak(`${pl.player === YOU ? "You" : "I"} played the ${name(pl.card)}.`);
      });
      const w = document.createElement("span");
      w.className = "who";
      w.textContent = pl.player === YOU ? "You" : "Me";
      wrap.append(el, w);
      return wrap;
    }));
  }

  function handCards() {
    const s = st();
    if (s.phase === "discard") return s.hands[YOU];
    if (s.phase === "peg") return s.peg.left[YOU];
    return s.kept ? s.kept[YOU] : s.hands[YOU];
  }

  function renderHand() {
    const s = st();
    const cards = handCards().slice().sort(Cards.byRank);
    const legal = s.phase === "peg" && s.peg.turn === YOU ? K.legalPlays(s, YOU) : null;
    $("hand").replaceChildren(...cards.map((c) => {
      let cls = selected.includes(c) ? "selected" : "";
      if (legal && !legal.includes(c)) cls += " dim";
      const el = cardEl(c, cls);
      el.addEventListener("pointerdown", () => showZoom(c, el));
      el.addEventListener("click", () => tapCard(c));
      return el;
    }));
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
    const s = st();
    const a = [];
    if (s.phase === "discard") {
      if (selected.length === 2) {
        a.push(actButton(`Put ${short(selected[0])} ${short(selected[1])} in ${cribOwner()} crib`, "primary", putInCrib,
          `Put the ${name(selected[0])} and the ${name(selected[1])} in ${cribOwner()} crib`));
      } else {
        a.push(actButton(`Choose ${2 - selected.length} more for ${cribOwner()} crib`, "info", null));
      }
    } else if (s.phase === "peg" && s.peg.turn === YOU) {
      if (K.mustGo(s, YOU)) a.push(actButton("Go", "primary", sayGo, "Say go: you can't play"));
      else if (selected.length === 1) {
        const count = s.peg.count + K.value(selected[0]);
        a.push(actButton(`Play ${short(selected[0])} (count ${count})`, "primary", playSelected, `Play the ${name(selected[0])}`));
      } else a.push(actButton("Tap a card to play", "info", null));
    } else if (s.phase === "peg") {
      a.push(actButton("My turn…", "info", null));
    } else if (s.phase === "show") {
      a.push(actButton("Count the hands", "primary", () => game.showing ? showStep(game.showing, true) : countNextHand("")));
    } else if (s.phase === "over") {
      a.push(actButton("See the result", "primary", () => finishGame("")));
    }
    $("actions").replaceChildren(...a);
  }

  // ---------- The pegboard ----------
  /* A traditional 121-hole board: three streets of 40 holes (grouped in fives)
     for each player, going out, back and out again, then the game hole. Each
     player has two pegs: the front one is the score, the back one the score
     before the last points. */
  function boardSvg() {
    const s = st();
    const W = 1100, X0 = 90, STEP = 21, GAP = 12;
    const hx = (i) => X0 + i * STEP + Math.floor(i / 5) * GAP;
    const streetY = (k) => 70 + k * 150;
    const laneY = (k, p) => streetY(k) + (p === YOU ? 0 : 46);
    function pos(score, p) {
      if (score <= 0) return { x: 40, y: laneY(0, p) };
      if (score >= 121) return { x: hx(39) + 60, y: streetY(2) + 23 };
      const k = Math.floor((score - 1) / 40), i = (score - 1) % 40;
      return { x: hx(k % 2 === 0 ? i : 39 - i), y: laneY(k, p) };
    }
    const out = [`<svg viewBox="0 0 ${W} 470" role="img" aria-label="Cribbage pegboard: you ${s.scores[YOU]}, me ${s.scores[CPU]}">`];
    out.push(`<rect class="bd-board" x="6" y="6" width="${W - 12}" height="458" rx="28"/>`);
    for (let k = 0; k < 3; k++) {
      for (const p of [YOU, CPU]) {
        for (let i = 0; i < 40; i++) out.push(`<circle class="bd-hole" cx="${hx(i)}" cy="${laneY(k, p)}" r="6"/>`);
      }
      // hole numbers every 10, along each street
      for (let i = 9; i < 40; i += 10) {
        const n = k * 40 + i + 1;
        const x = hx(k % 2 === 0 ? i : 39 - i);
        out.push(`<text class="bd-num" x="${x}" y="${streetY(k) - 22}" text-anchor="middle">${n}</text>`);
      }
    }
    out.push(`<circle class="bd-hole" cx="${hx(39) + 60}" cy="${streetY(2) + 23}" r="9"/>`);
    out.push(`<text class="bd-num" x="${hx(39) + 60}" y="${streetY(2) - 14}" text-anchor="middle">121</text>`);
    out.push(`<text class="bd-lane you" x="22" y="${laneY(0, YOU) - 18}">You</text>`);
    out.push(`<text class="bd-lane me" x="22" y="${laneY(0, CPU) + 40}">Me</text>`);
    for (const p of [YOU, CPU]) {
      const cls = p === YOU ? "you" : "me";
      const back = pos(s.prev[p], p), front = pos(s.scores[p], p);
      out.push(`<circle class="bd-peg back ${cls}" cx="${back.x}" cy="${back.y}" r="12"/>`);
      out.push(`<circle class="bd-peg ${cls}" cx="${front.x}" cy="${front.y}" r="16"/>`);
    }
    out.push("</svg>");
    return out.join("");
  }

  function showBoard() {
    const s = st();
    $("board-scores").innerHTML =
      `<span class="you">● You: ${s.scores[YOU]}</span><span class="me">● Me: ${s.scores[CPU]}</span>`;
    $("board").innerHTML = boardSvg();
    openPanel("panel-board");
    tell(`${scoreLine()} | First to 121 wins. | ${s.scores[YOU] >= s.scores[CPU]
      ? `You're ahead by ${s.scores[YOU] - s.scores[CPU]}.` : `I'm ahead by ${s.scores[CPU] - s.scores[YOU]}.`}`
      .replace("You're ahead by 0.", "We're tied."));
  }

  // ---------- Help and settings ----------
  const HELP = "Cribbage. Each deal, both players get six cards and put two of them in the crib, " +
    "an extra hand that belongs to the dealer. Then a starter card is turned up; if it's a jack, " +
    "the dealer scores 2 for his heels. Next comes the pegging: players take turns playing a card, " +
    "and the count goes up by each card's value. Picture cards count 10 and aces 1. You score 2 for " +
    "making the count 15 or 31, 2 for a pair, 6 for three of a kind, 12 for four, and a point per card " +
    "for a run of three or more. The count can't go over 31: if you can't play, you say go, and the " +
    "other player keeps playing; the last player to play scores 1. After all the cards are played, the " +
    "hands are counted, starting with the player who didn't deal, then the dealer's hand, then the crib. " +
    "A hand scores, together with the starter, 2 for each combination adding up to 15, 2 for each pair, " +
    "1 per card in each run, 4 for a flush in the hand or 5 if the starter matches, and 1 for his nobs: " +
    "the jack of the starter's suit. The crib only scores a flush if all five cards match. The deal " +
    "alternates, and the first player to 121 wins. If the loser hasn't reached 91, that's a skunk. " +
    "Tap a card to choose it, then tap the button below. Hold a card to see it big. Tap the score to see " +
    "the pegboard, and tap Hint for a suggestion.";

  function applySettings() {
    ui.applySettings();
    $("menu-stats").textContent = stats.games ? `Games played: ${stats.games}. You've won ${stats.won}.` : "";
  }

  function onSettingChange(key, value) {
    render();
    if (key === "silent" && value) setMessage("Playing silently. Hints will appear here.");
    if (key === "level") { speak(`I'll play at ${value} level.`); return false; }
    return undefined;
  }

  // ---------- Wiring ----------
  function init() {
    applySettings();
    if (!game || !game.st || !game.st.phase) {
      newGame();
    } else {
      render();
      const s = st();
      if (s.phase === "over") finishGame("");
      else if (s.phase === "show" && game.showing) showStep(game.showing, false);
      else if (s.phase === "peg" && s.peg.turn === CPU) scheduleCpu();
    }

    $("btn-score").addEventListener("click", showBoard);
    $("btn-hint").addEventListener("click", hint);
    $("btn-menu").addEventListener("click", () => { applySettings(); openPanel("panel-menu"); });
    $("btn-help").addEventListener("click", () => ui.showHelp(HELP));
    $("btn-new").addEventListener("click", () => {
      const s = st();
      if (s.phase === "over" || (s.handNo <= 1 && s.phase === "discard")) newGame();
      else openPanel("panel-confirm");
    });
    $("btn-confirm-yes").addEventListener("click", newGame);
    $("btn-show-next").addEventListener("click", showNext);
    $("btn-show-hear").addEventListener("click", () => { if (game.showing) speak(stepSpeech(game.showing)); });
    $("btn-result-new").addEventListener("click", newGame);
    $("btn-result-board").addEventListener("click", showBoard);
    $("message").addEventListener("click", sayMessage);
    $("btn-info").addEventListener("click", () => {
      settings.showInfo = !infoShown();
      save("settings", settings);
      render();
      if (settings.showInfo) sayMessage();
    });
    $("count").addEventListener("click", () => {
      const s = st();
      if (s.phase !== "peg") return;
      const cards = s.peg.seq.map(name);
      tell(`The count is ${s.peg.count}.` + (cards.length ? ` | Cards in this count: ${list(cards)}.` : ""));
    });
    $("pile-starter").addEventListener("pointerdown", () => {
      const face = document.querySelector("#pile-starter .card");
      if (st().starter !== null && face) showZoom(st().starter, face);
    });
    $("pile-starter").addEventListener("click", () => tell(st().starter !== null
      ? `The starter card is the ${name(st().starter)}. It counts with every hand and the crib.`
      : "The starter card is turned up once both of us have put cards in the crib."));
    $("pile-crib").addEventListener("click", () => tell(
      `The crib is ${cribOwner()}. It has ${plural(st().crib.length, "card")}. It's counted after the hands.`));
    $("pile-cpu").addEventListener("click", () => tell(`I have ${plural(cpuCardCount(), "card")} left to play.`));
    let wasNarrow = narrow();
    window.addEventListener("resize", () => { if (narrow() !== wasNarrow) { wasNarrow = narrow(); render(); } });
    for (const b of document.querySelectorAll("[data-close]")) {
      b.addEventListener("click", () => {
        stopSpeech();
        closePanels();
        if (st().phase === "over") finishGame("");
        else if (st().phase === "show" && game.showing) showStep(game.showing, false);
      });
    }
    ui.wireChoices(onSettingChange);
    ui.initVoices($("voice-select"), $("btn-test-voice"), "I play the 5 of hearts. Fifteen for 2.");
    ui.registerServiceWorker();
  }

  // Exposed for automated tests only.
  window.__crib = {
    get game() { return game; },
    get selected() { return selected; },
    setCpuDelay(ms) { cpuDelay = ms; },
    render() { render(); },
  };

  init();
})();
