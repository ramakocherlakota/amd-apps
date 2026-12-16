// Run with: node server/poker/test/server.test.js
// The poker server with friends, against an in-memory store and fake devices.
const assert = require("assert");
const H = require("../../../poker/engine.js");
const G = require("../game.js");
const { createServer, memoryStore } = require("../server.js");

let n = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

let seed = 3;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

// A pretend world: a clock, a store, and devices that remember what they were sent.
function world() {
  let clock = 1_700_000_000_000;
  const store = memoryStore();
  const inbox = {};
  const gone = new Set();
  const server = createServer({
    store, now: () => clock,
    send: async (id, msg) => {
      if (gone.has(id)) { const e = new Error("gone"); e.gone = true; throw e; }
      (inbox[id] = inbox[id] || []).push(JSON.parse(JSON.stringify(msg)));
    },
  });
  const P = G.PROTOCOL;
  const device = (id) => ({
    id,
    msgs: () => inbox[id] || [],
    last: (op) => (inbox[id] || []).filter((m) => !op || m.op === op).slice(-1)[0],
    clear: () => { inbox[id] = []; },
    send: (m) => server.message(id, JSON.stringify(Object.assign({ protocol: P }, m))),
  });
  return { store, server, device, inbox, gone, advance: (ms) => { clock += ms; }, now: () => clock };
}

// Start a game: a host and some friends, plus computer players.
async function setUp(w, friends, computers) {
  const host = w.device("c-host");
  await host.send({ op: "create", name: "Rama", computers });
  const j = host.last("joined");
  const people = [{ dev: host, token: j.token, seat: j.seat }];
  for (let k = 0; k < friends; k++) {
    const d = w.device("c-f" + k);
    await d.send({ op: "join", code: j.code, name: "Friend" });
    const jj = d.last("joined");
    assert.ok(jj, "friend joined: " + JSON.stringify(d.msgs()));
    people.push({ dev: d, token: jj.token, seat: jj.seat });
  }
  await host.send({ op: "start", code: j.code, token: j.token });
  return { code: j.code, people };
}
const latestView = (dev) => { const f = dev.last("frames"); return f ? f.frames[f.frames.length - 1].view : dev.last("joined").frame.view; };

function blindMove(v, i) {
  const o = H.options(v, i);
  const x = rnd();
  if (o.canRaise && x < 0.15) return { type: "raise", to: o.minRaiseTo };
  if (!o.canCheck && x < 0.3) return { type: "fold" };
  return { type: o.canCheck ? "check" : "call" };
}

t("create, join and start: everyone sees their own cards and nobody else's", async () => {
  const w = world();
  const { code, people } = await setUp(w, 2, 2);
  assert.match(code, /^[A-Z2-9]{6}$/);
  const g = await w.store.getGame(code);
  assert.equal(g.seats.length, 5);
  assert.deepEqual(g.seats.map((s) => s.kind), ["human", "human", "human", "computer", "computer"]);
  assert.equal(g.seats[1].name, "Friend");
  assert.equal(g.seats[2].name, "Friend 2");                         // same name: numbered
  assert.ok(!JSON.stringify(g).includes(people[0].token), "tokens are stored only as hashes");
  for (const p of people) {
    const v = latestView(p.dev);
    assert.equal(v.me, p.seat);
    assert.equal(v.players[p.seat].hole.length, 2);
    v.players.forEach((q, i) => { if (i !== p.seat) assert.deepEqual(q.hole, []); });
    assert.equal(v.deck, undefined);
  }
});

t("three people and two computer players play 150 hands to the end", async () => {
  const w = world();
  const { code, people } = await setUp(w, 2, 2);
  let hands = 0;
  for (let step = 0; step < 20000 && hands < 150; step++) {
    const v = latestView(people[0].dev);
    if (v.street === "done") {
      // Chips are never created or lost.
      const total = v.players.reduce((s, p) => s + p.chips, 0);
      assert.equal(total, v.stack * (v.players.length + v.players.reduce((s, p) => s + p.rebuys, 0)));
      // Everyone's screens agree on the public facts.
      for (const p of people) {
        const pv = latestView(p.dev);
        assert.equal(pv.handNo, v.handNo);
        assert.deepEqual(pv.board, v.board);
        assert.deepEqual(pv.players.map((x) => x.chips), v.players.map((x) => x.chips));
      }
      hands++;
      for (const p of people) await p.dev.send({ op: "next", code, token: p.token });
      continue;
    }
    const who = people.find((p) => p.seat === v.toAct);
    assert.ok(who, "only people are ever waited for");
    await who.dev.send({ op: "act", code, token: who.token, action: blindMove(latestView(who.dev), who.seat) });
    assert.ok(!who.dev.last("error") || who.dev.last("error") !== who.dev.msgs().slice(-1)[0], "move refused: " + JSON.stringify(who.dev.last("error")));
  }
  assert.equal(hands, 150);
  // Across every frame sent to anyone: no deck, and nobody else's cards before the showdown.
  let frames = 0;
  for (const p of people) {
    for (const m of p.dev.msgs().filter((m) => m.op === "frames")) {
      for (const f of m.frames) {
        frames++;
        assert.equal(f.view.deck, undefined);
        f.view.players.forEach((q, i) => {
          if (i !== p.seat && f.view.street !== "done") assert.deepEqual(q.hole, [], "saw someone's cards early");
        });
        if (f.view.street !== "done") assert.deepEqual(f.view.reasons, [], "computer reasoning sent mid-hand");
      }
    }
  }
  assert.ok(frames > 1000);
  // A computer player's reasoning reaches people only for hands it showed.
  const g = await w.store.getGame(code);
  assert.ok(g.version > 150);
});

t("moves out of turn, bad tokens, old versions and late joiners are refused", async () => {
  const w = world();
  const { code, people } = await setUp(w, 1, 1);
  const v = latestView(people[0].dev);
  const notMe = people.find((p) => p.seat !== v.toAct);
  await notMe.dev.send({ op: "act", code, token: notMe.token, action: { type: "fold" } });
  assert.equal(notMe.dev.last().op, "error");
  assert.equal(notMe.dev.last().code, "turn");
  await notMe.dev.send({ op: "act", code, token: "not-a-token", action: { type: "fold" } });
  assert.equal(notMe.dev.last().code, "token");
  await notMe.dev.send({ op: "act", code: "ZZZZZZ", token: notMe.token, action: { type: "fold" } });
  assert.equal(notMe.dev.last().code, "nogame");
  await w.server.message("c-x", JSON.stringify({ op: "join", code, name: "Late", protocol: 0 }));
  assert.equal(w.inbox["c-x"].slice(-1)[0].code, "protocol");
  await w.server.message("c-x", JSON.stringify({ op: "join", code, name: "Late", protocol: G.PROTOCOL }));
  assert.equal(w.inbox["c-x"].slice(-1)[0].code, "started");
  await w.server.message("c-x", "{not json");
  assert.equal(w.inbox["c-x"].slice(-1)[0].code, "bad");
  await w.server.message("c-x", "x".repeat(10000));
  assert.equal(w.inbox["c-x"].slice(-1)[0].code, "bad");
  // Only the host can start a game.
  const w2 = world();
  const h = w2.device("h");
  await h.send({ op: "create", name: "Host", computers: 1 });
  const f = w2.device("f");
  await f.send({ op: "join", code: h.last("joined").code, name: "Friend" });
  await f.send({ op: "start", code: h.last("joined").code, token: f.last("joined").token });
  assert.equal(f.last().code, "host");
  // A game can't start with one person and no computer players.
  const w3 = world();
  const a = w3.device("a");
  await a.send({ op: "create", name: "Alone", computers: 0 });
  await a.send({ op: "start", code: a.last("joined").code, token: a.last("joined").token, computers: 0 });
  assert.equal(a.last().code, "alone");
});

t("a missed turn checks or folds; two make you away; moving brings you back", async () => {
  const w = world();
  const { code, people } = await setUp(w, 1, 1);
  const findTurn = () => { const v = latestView(people[0].dev); return people.find((p) => p.seat === v.toAct); };
  // Play until it's a person's turn with time running.
  let p = findTurn();
  assert.ok(p);
  const before = latestView(p.dev);
  await p.dev.send({ op: "tick", code, token: p.token });          // too early: nothing happens
  assert.equal(latestView(p.dev).toAct, before.toAct);
  w.advance(G.TURN_MS + 60 * 1000);
  await people[0].dev.send({ op: "tick", code, token: people[0].token });
  let g = await w.store.getGame(code);
  assert.equal(g.seats[p.seat].missed, 1);
  assert.equal(g.seats[p.seat].away, false);
  const auto = g.t.history.filter((h) => h.player === p.seat).slice(-1)[0];
  assert.ok(["check", "fold"].includes(auto.type));
  // Miss again (whenever that person is next due) and they're away.
  for (let k = 0; k < 400; k++) {
    g = await w.store.getGame(code);
    if (g.seats[p.seat].away) break;
    const v = latestView(people[0].dev);
    if (v.street === "done") { for (const q of people) await q.dev.send({ op: "next", code, token: q.token }); continue; }
    const due = findTurn();
    if (due.seat === p.seat) { w.advance(G.TURN_MS + 60 * 1000); await people[0].dev.send({ op: "tick", code, token: people[0].token }); }
    else await due.dev.send({ op: "act", code, token: due.token, action: { type: "call" } });
  }
  assert.equal(g.seats[p.seat].away, true);
  // While away they never hold things up: it's never their turn on screen.
  // (Pressing "Next hand" would count as coming back, so only the others press it.)
  const others = people.filter((q) => q !== p);
  for (let k = 0; k < 60; k++) {
    const v = latestView(others[0].dev);
    if (v.street === "done") { for (const q of others) await q.dev.send({ op: "next", code, token: q.token }); continue; }
    assert.notEqual(v.toAct, p.seat);
    const due = findTurn();
    await due.dev.send({ op: "act", code, token: due.token, action: { type: "call" } });
  }
  // Coming back (a reload) clears it.
  const back = w.device("c-back");
  await back.send({ op: "resume", code, token: p.token });
  assert.equal(back.last("joined").seat, p.seat);
  g = await w.store.getGame(code);
  assert.equal(g.seats[p.seat].away, false);
});

t("next hand waits for everyone, or starts a little after the first person is ready", async () => {
  const w = world();
  const { code, people } = await setUp(w, 2, 0);
  // Finish a hand quickly: everyone folds to the big blind.
  const finish = async () => {
    for (let k = 0; k < 20; k++) {
      const v = latestView(people[0].dev);
      if (v.street === "done") return v.handNo;
      const due = people.find((p) => p.seat === v.toAct);
      await due.dev.send({ op: "act", code, token: due.token, action: { type: H.options(latestView(due.dev), due.seat).canCheck ? "check" : "fold" } });
    }
    throw new Error("hand didn't finish");
  };
  const h1 = await finish();
  await people[0].dev.send({ op: "next", code, token: people[0].token });
  assert.equal(latestView(people[0].dev).handNo, h1, "one person ready isn't enough");
  await people[1].dev.send({ op: "next", code, token: people[1].token });
  await people[2].dev.send({ op: "next", code, token: people[2].token });
  assert.equal(latestView(people[0].dev).handNo, h1 + 1, "everyone ready: next hand");
  const h2 = await finish();
  await people[0].dev.send({ op: "next", code, token: people[0].token });
  w.advance(G.NEXT_HAND_MS + 1000);
  await people[0].dev.send({ op: "tick", code, token: people[0].token });
  assert.equal(latestView(people[2].dev).handNo, h2 + 1, "the others were waited for long enough");
});

t("two people pressing at the same moment: both count, the hand starts once", async () => {
  const w = world();
  const { code, people } = await setUp(w, 1, 0);
  for (let k = 0; k < 20; k++) {
    const v = latestView(people[0].dev);
    if (v.street === "done") break;
    const due = people.find((p) => p.seat === v.toAct);
    await due.dev.send({ op: "act", code, token: due.token, action: { type: "fold" } });
  }
  const h = latestView(people[0].dev).handNo;
  await Promise.all(people.map((p) => p.dev.send({ op: "next", code, token: p.token })));
  const g = await w.store.getGame(code);
  assert.equal(g.t.handNo, h + 1);
  for (const p of people) assert.equal(latestView(p.dev).handNo, h + 1);
});

t("reconnecting: a dropped line is forgotten, a resume gets the table back", async () => {
  const w = world();
  const { code, people } = await setUp(w, 1, 1);
  const friend = people[1];
  w.gone.add(friend.dev.id);
  // Something happens; sending to the dropped line fails and it's removed.
  for (let k = 0; k < 10; k++) {
    const v = latestView(people[0].dev);
    if (v.street === "done") break;
    const due = people.find((p) => p.seat === v.toAct);
    if (due === friend) break;
    await due.dev.send({ op: "act", code, token: due.token, action: { type: "call" } });
  }
  await w.server.disconnect(friend.dev.id);
  let g = await w.store.getGame(code);
  assert.deepEqual(g.seats[friend.seat].conns, []);
  const again = w.device("c-again");
  await again.send({ op: "resume", code, token: friend.token });
  const j = again.last("joined");
  assert.equal(j.seat, friend.seat);
  assert.equal(j.frame.view.me, friend.seat);
  assert.equal(j.frame.view.players[friend.seat].hole.length, 2);
  g = await w.store.getGame(code);
  assert.deepEqual(g.seats[friend.seat].conns, ["c-again"]);
  assert.equal(await w.store.getConn(friend.dev.id), null);
});

(async () => {
  for (const [name, fn] of tests) {
    const t0 = Date.now();
    await fn();
    n++;
    console.log(`  ok  ${name} (${Date.now() - t0} ms)`);
  }
  console.log(`${n} server tests passed`);
})().catch((e) => { console.error(e); process.exit(1); });
