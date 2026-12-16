/* A poker game with friends: the rules of the room, with no AWS in it.

   A game record is plain data (stored as one item). It holds the seats, the real
   table from poker/engine.js (deck and all), and the computer players' reasoning.
   Nothing here talks to the network: each operation takes the record, changes it,
   and returns what each seat should be sent. server.js does the storing and sending.

   Seats are taken in the lobby; the host starts the game, filling the empty places
   with computer players. Everyone is identified by a secret token handed out when
   they join; only its hash is kept. Turns have a deadline: when it passes, any
   player's device can ask for a "tick", and a player who hasn't moved checks or
   folds. After two missed turns they're marked away and fold or check at once
   until they come back. */
"use strict";
const crypto = require("crypto");
const H = require("../../poker/engine.js");
const AI = require("../../poker/ai.js");
const V = require("../../poker/view.js");

const PROTOCOL = 1;
const MAX_SEATS = 6;
const TURN_MS = Number(process.env.POKER_TURN_MS) || 60 * 1000;   // time for a person to make a move (the dev server can shorten it)
const PLAYBACK_MS = 2500;             // allowance per move for the screens to play it back
const NEXT_HAND_MS = 25 * 1000;       // after the first "Next hand", the rest get this long
const MISSES_BEFORE_AWAY = 2;
const EXPIRE_S = 12 * 3600;           // a game nobody touches is deleted after this

const COMPUTERS = [
  { name: "Rose", style: "careful" }, { name: "Hank", style: "bluffer" }, { name: "Mae", style: "solid" },
  { name: "Ozzie", style: "wild" }, { name: "Lou", style: "loose" },
];

// Codes avoid letters that look alike (no I, L, O, 0, 1).
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function newCode() {
  let s = "";
  for (let k = 0; k < 6; k++) s += CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
  return s;
}
const newToken = () => crypto.randomBytes(24).toString("hex");
const hash = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
const random = () => crypto.randomInt(2 ** 47) / 2 ** 47;      // card shuffles use this

class GameError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function cleanName(name) {
  const s = String(name || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 20);
  if (!s) throw new GameError("name", "Please enter your name.");
  return s;
}

function create({ name, computers, now }) {
  const token = newToken();
  const game = {
    code: newCode(), protocol: PROTOCOL, version: 0,
    status: "lobby", created: now, updated: now,
    computers: Math.max(0, Math.min(MAX_SEATS - 1, Number(computers) || 0)),
    seats: [{ name: cleanName(name), kind: "human", tokenHash: hash(token), missed: 0, away: false, conns: [], ready: false }],
    t: null, aiLog: [], deadline: null, readySince: null,
  };
  touch(game, now);
  return { game, token, seat: 0 };
}

function touch(game, now) {
  game.updated = now;
  game.expires = Math.floor(now / 1000) + EXPIRE_S;
}

// Which seat a token belongs to (or an error).
function seatOf(game, token) {
  const h = hash(token);
  const i = game.seats.findIndex((s) => s.kind === "human" && s.tokenHash === h);
  if (i < 0) throw new GameError("token", "That invitation isn't valid for this game.");
  return i;
}

function join(game, { name, now }) {
  if (game.status !== "lobby") throw new GameError("started", "That game has already started.");
  const humans = game.seats.length;
  if (humans >= MAX_SEATS) throw new GameError("full", "That game is full.");
  let nm = cleanName(name);
  // Two people with the same name would be confusing: number the second.
  const taken = new Set(game.seats.map((s) => s.name.toLowerCase()));
  for (let k = 2; taken.has(nm.toLowerCase()); k++) nm = `${cleanName(name).slice(0, 17)} ${k}`;
  const token = newToken();
  game.seats.push({ name: nm, kind: "human", tokenHash: hash(token), missed: 0, away: false, conns: [], ready: false });
  // Fewer computer players when the table fills with people.
  game.computers = Math.min(game.computers, MAX_SEATS - game.seats.length);
  touch(game, now);
  return { token, seat: game.seats.length - 1 };
}

function lobbyView(game, seat) {
  return {
    code: game.code, status: game.status, you: seat, host: 0,
    computers: game.computers, maxSeats: MAX_SEATS,
    seats: game.seats.map((s) => ({ name: s.name, kind: s.kind, style: s.style || null, connected: s.kind === "computer" || s.conns.length > 0, away: !!s.away, ready: !!s.ready })),
  };
}

function start(game, { seat, computers, now }) {
  if (seat !== 0) throw new GameError("host", "Only the person who made the game can start it.");
  if (game.status !== "lobby") throw new GameError("started", "The game has already started.");
  if (computers !== undefined) game.computers = Math.max(0, Math.min(MAX_SEATS - game.seats.length, Number(computers) || 0));
  if (game.seats.length + game.computers < 2) throw new GameError("alone", "Add at least one computer player, or wait for a friend to join.");
  const names = new Set(game.seats.map((s) => s.name.toLowerCase()));
  for (const c of COMPUTERS.filter((c) => !names.has(c.name.toLowerCase())).slice(0, game.computers)) {
    game.seats.push({ name: c.name, kind: "computer", style: c.style, conns: [] });
  }
  game.t = H.newTable(game.seats.map((s) => ({ name: s.name, style: s.kind === "computer" ? s.style : null })));
  game.status = "playing";
  const out = beginHand(game, now);
  touch(game, now);
  return out;
}

/* ----- The table moving on ----- */

// Collect one frame per move, per seat: { seat: [frames] }.
function recorder(game) {
  const frames = {};
  game.seats.forEach((s, i) => { if (s.kind === "human") frames[i] = []; });
  return {
    frames,
    snap() {
      const events = game.t.events.splice(0);
      for (const i of Object.keys(frames)) {
        frames[i].push({ view: V.view(game.t, Number(i), { aiLog: game.aiLog }), events: V.events(events, game.t) });
      }
    },
  };
}

function beginHand(game, now) {
  const rec = recorder(game);
  game.seats.forEach((s) => { if (s.kind === "human") s.ready = false; });
  game.readySince = null;
  H.startHand(game.t, random);
  game.aiLog = [];
  rec.snap();
  return carryOn(game, rec, now);
}

// Let computer players and away players move until a present person has to act or
// the hand ends. Sets the next deadline.
function carryOn(game, rec, now) {
  const t = game.t;
  let moves = rec.frames[Object.keys(rec.frames)[0]].length;
  for (let guard = 0; guard < 500 && t.street !== "done" && t.toAct >= 0; guard++) {
    const i = t.toAct;
    const seat = game.seats[i];
    if (seat.kind === "computer") {
      const street = t.street;
      const d = AI.decide(t, i, random);
      H.act(t, i, d);
      const h = t.history[t.history.length - 1];
      game.aiLog.push({ player: i, street, type: h.type, to: h.to, amount: h.amount, allIn: h.allIn, why: d.why });
    } else if (seat.away) {
      H.act(t, i, defaultMove(t, i));
    } else break;
    rec.snap();
    moves++;
  }
  if (t.street === "done") { game.deadline = null; }
  else game.deadline = now + TURN_MS + moves * PLAYBACK_MS;
  return rec.frames;
}

const defaultMove = (t, i) => (H.options(t, i).canCheck ? { type: "check" } : { type: "fold" });

function act(game, { seat, action, now }) {
  const t = game.t;
  if (game.status !== "playing" || t.street === "done") throw new GameError("turn", "The hand is over.");
  if (t.toAct !== seat) throw new GameError("turn", "It isn't your turn.");
  const a = action || {};
  if (!["fold", "check", "call", "raise"].includes(a.type)) throw new GameError("move", "That isn't a move.");
  const s = game.seats[seat];
  s.missed = 0;
  s.away = false;
  const rec = recorder(game);
  try {
    H.act(t, seat, a.type === "raise" ? { type: "raise", to: Number(a.to) } : { type: a.type });
  } catch (e) {
    throw new GameError("move", "That move isn't allowed right now.");
  }
  rec.snap();
  const out = carryOn(game, rec, now);
  touch(game, now);
  return out;
}

// "Next hand": starts when every present person has asked, or a little after the first.
function next(game, { seat, now }) {
  if (game.status !== "playing" || game.t.street !== "done") return null;
  game.seats[seat].ready = true;
  game.seats[seat].away = false;
  if (!game.readySince) game.readySince = now;
  touch(game, now);
  const waiting = game.seats.filter((s) => s.kind === "human" && !s.ready && !s.away && s.conns.length > 0);
  if (waiting.length) return null;
  return beginHand(game, now);
}

/* A device noticed a deadline passing. Whoever was due to move checks or folds; a
   hand that's over starts the next one if people were left waiting. Returns frames,
   or null if nothing was due. */
function tick(game, { now }) {
  if (game.status !== "playing") return null;
  const t = game.t;
  if (t.street === "done") {
    if (game.readySince && now >= game.readySince + NEXT_HAND_MS) return beginHand(game, now);
    return null;
  }
  if (!game.deadline || now < game.deadline) return null;
  const i = t.toAct;
  const s = game.seats[i];
  if (!s || s.kind !== "human") return null;
  s.missed = (s.missed || 0) + 1;
  if (s.missed >= MISSES_BEFORE_AWAY) s.away = true;
  const rec = recorder(game);
  H.act(t, i, defaultMove(t, i));
  rec.snap();
  const out = carryOn(game, rec, now);
  touch(game, now);
  return out;
}

// Coming back: no longer away. If it's your turn, you get a fresh minute.
function comeBack(game, { seat, now }) {
  const s = game.seats[seat];
  s.away = false;
  s.missed = 0;
  if (game.status === "playing" && game.t.street !== "done" && game.t.toAct === seat) {
    game.deadline = Math.max(game.deadline || 0, now + TURN_MS);
  }
  touch(game, now);
}

// What a seat needs after (re)connecting: the lobby, or the table as it is now.
function currentFrame(game, seat) {
  if (game.status !== "playing") return null;
  return { view: V.view(game.t, seat, { aiLog: game.aiLog }), events: [] };
}

module.exports = {
  PROTOCOL, MAX_SEATS, TURN_MS, NEXT_HAND_MS, GameError, COMPUTERS,
  create, join, start, act, next, tick, comeBack, seatOf, lobbyView, currentFrame, hash,
};
