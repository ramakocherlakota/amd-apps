/* Handles WebSocket connections and messages for poker with friends.

   Independent of AWS: give it a store (games and connections) and a send function.
   handler.js wires it to API Gateway and DynamoDB; dev-server.js to a local
   WebSocket server and memory, for testing.

   Messages from a device, all JSON with "op":
     create { name, computers }       make a game; you're the host
     join   { code, name }            take a seat in a game that hasn't started
     resume { code, token }           come back to your seat (after a reload or a dropped line)
     start  { code, token, computers } host only: begin, filling empty seats with computer players
     act    { code, token, action }   your move: { type: fold|check|call|raise, to }
     next   { code, token }           ready for the next hand
     tick   { code, token }           a deadline passed: let the game move on
     leave  { code, token }           leave the game (your seat folds from now on)
     ping                             keep-alive
   Messages to a device:
     joined { code, token, seat, lobby, frame? }   you're in (keep the token)
     lobby  { lobby }                               who's at the table
     frames { frames, deadline, now }               moves to play back, one frame each
     error  { code, message }
     pong */
"use strict";
const G = require("./game.js");

const MAX_MESSAGE = 4096;
const MAX_CONNS_PER_SEAT = 3;

const MAX_SEND = 60 * 1024;            // API Gateway takes up to 128 KB a message; stay well under

class Conflict extends Error {}

// Split frames into messages of a safe size (in order; a device plays them back in turn).
function batches(frames) {
  const out = [];
  let cur = [], size = 0;
  for (const f of frames) {
    const n = JSON.stringify(f).length;
    if (cur.length && size + n > MAX_SEND) { out.push(cur); cur = []; size = 0; }
    cur.push(f);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

function createServer({ store, send, now = () => Date.now(), log = () => {} }) {
  // Load a game, change it, save it only if nobody else saved in between; retry if they did.
  async function update(code, change) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const game = await store.getGame(code);
      if (!game) throw new G.GameError("nogame", "There's no game with that code. Check it, or ask for a new invitation.");
      const before = game.version;
      const result = change(game);
      if (result === false) return { game, result: null, saved: false };   // nothing changed
      try {
        await store.putGame(game, before);
        return { game, result, saved: true };
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
      }
    }
    throw new G.GameError("busy", "The table is busy. Please try again.");
  }

  async function post(connId, msg) {
    try {
      await send(connId, msg);
      return true;
    } catch (e) {
      if (e && e.gone) { await dropConn(connId).catch(() => {}); return false; }
      log("send failed", connId, e && e.message);
      return false;
    }
  }

  // Send each person what they should see. framesBySeat: { seat: [frames] }.
  async function deliver(game, framesBySeat) {
    const jobs = [];
    game.seats.forEach((s, i) => {
      if (s.kind !== "human") return;
      const frames = framesBySeat && framesBySeat[i];
      if (!frames || !frames.length) return;
      for (const batch of batches(frames)) {
        for (const c of s.conns) jobs.push(post(c, { op: "frames", frames: batch, deadline: game.deadline, now: now() }));
      }
    });
    await Promise.all(jobs);
  }
  async function deliverLobby(game, exceptConn) {
    const jobs = [];
    game.seats.forEach((s, i) => {
      if (s.kind !== "human") return;
      for (const c of s.conns) if (c !== exceptConn) jobs.push(post(c, { op: "lobby", lobby: G.lobbyView(game, i), deadline: game.deadline, now: now() }));
    });
    await Promise.all(jobs);
  }

  function attach(game, seat, connId) {
    const s = game.seats[seat];
    s.conns = s.conns.filter((c) => c !== connId);
    s.conns.push(connId);
    if (s.conns.length > MAX_CONNS_PER_SEAT) s.conns = s.conns.slice(-MAX_CONNS_PER_SEAT);
  }

  async function dropConn(connId) {
    const c = await store.getConn(connId);
    await store.deleteConn(connId);
    if (!c) return;
    const { game, saved } = await update(c.code, (g) => {
      const s = g.seats[c.seat];
      if (!s || !s.conns.includes(connId)) return false;
      s.conns = s.conns.filter((x) => x !== connId);
      return true;
    }).catch(() => ({}));
    if (saved && game.status === "lobby") await deliverLobby(game);
  }

  async function joined(connId, game, seat, token) {
    await store.putConn(connId, { code: game.code, seat, expires: game.expires });
    await post(connId, { op: "joined", code: game.code, token, seat, lobby: G.lobbyView(game, seat), frame: G.currentFrame(game, seat), deadline: game.deadline, now: now() });
  }

  const ops = {
    async create(connId, m) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const { game, token, seat } = G.create({ name: m.name, computers: m.computers, now: now() });
        attach(game, seat, connId);
        try {
          await store.putGame(game, null);         // only if that code is free
        } catch (e) {
          if (e instanceof Conflict) continue;
          throw e;
        }
        await joined(connId, game, seat, token);
        return;
      }
      throw new G.GameError("busy", "Couldn't make a game just now. Please try again.");
    },
    async join(connId, m) {
      const code = String(m.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      let token, seat;
      const { game } = await update(code, (g) => {
        ({ token, seat } = G.join(g, { name: m.name, now: now() }));
        attach(g, seat, connId);
      });
      await joined(connId, game, seat, token);
      await deliverLobby(game, connId);
    },
    async resume(connId, m) {
      let seat;
      const { game } = await update(m.code, (g) => {
        seat = G.seatOf(g, m.token);
        attach(g, seat, connId);
        G.comeBack(g, { seat, now: now() });
      });
      await joined(connId, game, seat, m.token);
      await deliverLobby(game, connId);
    },
    async start(connId, m) {
      const { game, result } = await update(m.code, (g) => G.start(g, { seat: G.seatOf(g, m.token), computers: m.computers, now: now() }));
      await deliverLobby(game);
      await deliver(game, result);
    },
    async act(connId, m) {
      const { game, result } = await update(m.code, (g) => G.act(g, { seat: G.seatOf(g, m.token), action: m.action, now: now() }));
      await deliver(game, result);
    },
    async next(connId, m) {
      const { game, result } = await update(m.code, (g) => {
        const r = G.next(g, { seat: G.seatOf(g, m.token), now: now() });
        return r;      // null still saves: "ready" was recorded
      });
      if (result) await deliver(game, result);
      else await deliverLobby(game);
    },
    async tick(connId, m) {
      const { game, result } = await update(m.code, (g) => {
        G.seatOf(g, m.token);
        const r = G.tick(g, { now: now() });
        return r ? r : false;
      });
      if (result) { await deliverLobby(game); await deliver(game, result); }
    },
    async leave(connId, m) {
      const { game } = await update(m.code, (g) => {
        const seat = G.seatOf(g, m.token);
        const s = g.seats[seat];
        s.conns = s.conns.filter((c) => c !== connId);
        if (g.status === "playing") s.away = true;
        return true;
      });
      await store.deleteConn(connId);
      await deliverLobby(game);
    },
    async ping(connId) { await post(connId, { op: "pong", now: now() }); },
  };

  return {
    async connect() {},
    async disconnect(connId) { await dropConn(connId); },
    async message(connId, raw) {
      let m;
      try {
        if (typeof raw !== "string" || raw.length > MAX_MESSAGE) throw new Error("size");
        m = JSON.parse(raw);
        if (!m || typeof m !== "object" || typeof m.op !== "string") throw new Error("shape");
      } catch (e) {
        await post(connId, { op: "error", code: "bad", message: "That message wasn't understood." });
        return;
      }
      if (m.op !== "ping" && m.protocol !== G.PROTOCOL) {
        await post(connId, { op: "error", code: "protocol", message: "A new version of the game is ready. Please reload the page." });
        return;
      }
      const fn = ops[m.op];
      if (!fn) { await post(connId, { op: "error", code: "bad", message: "That message wasn't understood." }); return; }
      try {
        await fn(connId, m);
      } catch (e) {
        if (e instanceof G.GameError) await post(connId, { op: "error", code: e.code, message: e.message, about: m.op });
        else {
          log("error", m.op, e && e.stack);
          await post(connId, { op: "error", code: "server", message: "Something went wrong on the server. Please try again.", about: m.op });
        }
      }
    },
  };
}

// A store kept in memory, for tests and the local dev server. Copies in and out, like a database.
function memoryStore() {
  const games = new Map(), conns = new Map();
  const copy = (x) => JSON.parse(JSON.stringify(x));
  return {
    games, conns,
    async getGame(code) { return games.has(code) ? copy(games.get(code)) : null; },
    async putGame(game, expected) {
      const cur = games.get(game.code);
      if (expected === null ? !!cur : !cur || cur.version !== expected) throw new Conflict("version");
      game.version = (expected === null ? 0 : expected) + 1;
      games.set(game.code, copy(game));
    },
    async getConn(id) { return conns.has(id) ? copy(conns.get(id)) : null; },
    async putConn(id, data) { conns.set(id, copy(data)); },
    async deleteConn(id) { conns.delete(id); },
  };
}

module.exports = { createServer, memoryStore, Conflict, batches };
