/* The online table: the game runs on the server (server/poker), with friends on
   other devices. It sends the same frames as the offline table (table-local.js),
   so the screen plays them back the same way.

   Usage: const table = RemoteTable.create({ url, load, save, onFrames, onLobby, onStatus, onError });
          table.create({ name, computers }), table.join({ code, name }), table.start({ computers }),
          table.act(action), table.nextHand(), table.leave(), table.resume()
          table.hasGame(), table.current(), table.lobby, table.code, table.deadline() (this device's clock)
   onFrames(frames, { reset }) — reset: true means "this is the table as it is now; drop anything queued"
   onLobby(lobby)              — who's at the table, and whether the game has started
   onStatus("connecting" | "connected" | "offline")
   onError({ code, message, about })

   The connection is a WebSocket. When it drops (a phone going to sleep, a train
   tunnel), it comes back by itself and picks up your seat with the token saved here.
   Nobody has to keep polling: the server sends moves as they happen. Turn time limits
   are checked by whichever device notices a deadline has passed (it sends "tick"). */
(function (root) {
  "use strict";
  const PROTOCOL = 1;
  const NEXT_HAND_MS = 25 * 1000;        // the server's wait for others after "Next hand"
  const PING_MS = 8 * 60 * 1000;         // API Gateway closes connections idle for 10 minutes

  function create(opts) {
    const load = opts.load || (() => null);
    const save = opts.save || (() => {});
    const noop = () => {};
    const onFrames = opts.onFrames || noop, onLobby = opts.onLobby || noop;
    const onStatus = opts.onStatus || noop, onError = opts.onError || noop;
    const WS = opts.WebSocket || root.WebSocket;
    const url = opts.url;

    let st = load("online", null);         // { code, token, seat, name } once you have a seat
    let ws = null, status = "offline", backoff = 1000, retryTimer = null, pingTimer = null;
    let outbox = [];                       // waiting for the connection to open
    let lobby = null, view = null;
    let deadline = null;                   // on this device's clock
    let tickTimer = null, nextTimer = null, ticks = 0;
    let stopped = false;

    const setStatus = (s) => { if (s !== status) { status = s; onStatus(s); } };
    const persist = () => save("online", st);

    function connect() {
      if (stopped || ws) return;
      clearTimeout(retryTimer);
      setStatus("connecting");
      let sock;
      try { sock = new WS(url); } catch (e) { scheduleRetry(); return; }
      ws = sock;
      sock.onopen = () => {
        if (ws !== sock) return;
        backoff = 1000;
        setStatus("connected");
        // Pick up your seat first, then anything that was waiting.
        if (st && st.token) raw({ op: "resume", code: st.code, token: st.token });
        const waiting = outbox;
        outbox = [];
        for (const m of waiting) raw(m);
        clearInterval(pingTimer);
        pingTimer = setInterval(() => raw({ op: "ping" }), PING_MS);
      };
      sock.onmessage = (e) => { if (ws === sock) receive(e.data); };
      sock.onclose = () => {
        if (ws !== sock) return;
        ws = null;
        clearInterval(pingTimer);
        setStatus("offline");
        scheduleRetry();
      };
      sock.onerror = () => {};
    }
    function scheduleRetry() {
      if (stopped || !wanted()) return;
      clearTimeout(retryTimer);
      // Don't keep trying from a page nobody is looking at; coming back reconnects.
      if (root.document && root.document.hidden) return;
      retryTimer = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 30000);
    }
    const wanted = () => !!(st && st.token) || outbox.length > 0;

    function raw(m) {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(Object.assign({ protocol: PROTOCOL }, m)));
      else { outbox.push(m); connect(); }
    }
    // A message about your seat.
    function mine(m) {
      if (!st || !st.token) return;
      raw(Object.assign({ code: st.code, token: st.token }, m));
    }

    function clock(m) {
      if (m.deadline === undefined) return;
      deadline = m.deadline ? m.deadline - m.now + Date.now() : null;
      ticks = 0;
      armTick();
    }
    // When the time is up, ask the server to move things along (a little later than
    // exactly on time, and not all devices at once).
    function armTick() {
      clearTimeout(tickTimer);
      if (!deadline || !view || view.street === "done") return;
      const wait = Math.max(0, deadline - Date.now()) + 800 + Math.random() * 1500;
      tickTimer = setTimeout(() => {
        if (ticks++ >= 6) return;
        mine({ op: "tick" });
        deadline = Date.now() + 4000;     // if nothing changes, try again shortly
        armTick();
      }, wait);
    }

    function receive(data) {
      let m;
      try { m = JSON.parse(data); } catch (e) { return; }
      switch (m.op) {
        case "joined": {
          st = { code: m.code, token: m.token, seat: m.seat, name: m.lobby.seats[m.seat].name };
          persist();
          lobby = m.lobby;
          onLobby(lobby);
          if (m.frame) { view = m.frame.view; onFrames([m.frame], { reset: true }); }
          clock(m);
          break;
        }
        case "lobby":
          lobby = m.lobby;
          onLobby(lobby);
          clock(m);
          break;
        case "frames":
          if (!m.frames || !m.frames.length) break;
          view = m.frames[m.frames.length - 1].view;
          if (view.street !== "done") clearTimeout(nextTimer);
          onFrames(m.frames, { reset: false });
          clock(m);
          break;
        case "error":
          if (m.code === "protocol" && root.location) { root.location.reload(); return; }
          // Your seat is gone (the game expired, or the invitation was for another game).
          if ((m.code === "token" || m.code === "nogame") && (m.about === "resume" || m.about === "act" || m.about === "next")) {
            st = null;
            persist();
          }
          onError(m);
          break;
        default:
      }
    }

    if (root.document) {
      root.document.addEventListener("visibilitychange", () => {
        if (!root.document.hidden && !ws && wanted()) { backoff = 1000; connect(); }
      });
    }
    if (st && st.token) connect();

    return {
      get seat() { return st ? st.seat : 0; },
      get code() { return st ? st.code : null; },
      get name() { return st ? st.name : null; },
      get lobby() { return lobby; },
      get status() { return status; },
      hasGame: () => !!view,
      hasSeat: () => !!(st && st.token),
      current: () => view,
      deadline: () => deadline,
      create(o) { st = null; persist(); raw({ op: "create", name: o.name, computers: o.computers }); },
      join(o) { st = null; persist(); raw({ op: "join", code: o.code, name: o.name }); },
      resume() { mine({ op: "resume" }); },
      start(o) { mine({ op: "start", computers: o && o.computers }); },
      act(action) { mine({ op: "act", action }); },
      nextHand() {
        mine({ op: "next" });
        // If the others don't press it, the server lets the game go on after a while.
        clearTimeout(nextTimer);
        nextTimer = setTimeout(() => mine({ op: "tick" }), NEXT_HAND_MS + 1500);
      },
      leave() {
        mine({ op: "leave" });
        st = null;
        persist();
        setTimeout(() => this.close(), 300);
      },
      close() {
        stopped = true;
        clearTimeout(retryTimer); clearTimeout(tickTimer); clearTimeout(nextTimer); clearInterval(pingTimer);
        if (ws) { const s = ws; ws = null; try { s.close(); } catch (e) { /* already closed */ } }
      },
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RemoteTable = api;
})(this);
