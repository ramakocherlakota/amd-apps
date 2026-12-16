/* A local poker server for trying things out: the same game code as on AWS, with a
   plain WebSocket server and memory instead of API Gateway and DynamoDB.

     cd server/poker && npm install && npm run dev        (ws://localhost:8787)

   Then serve the repo (python3 -m http.server 8765 from its root) and open
   http://localhost:8765/poker/?server=ws://localhost:8787 */
"use strict";
const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const { createServer, memoryStore } = require("./server.js");

const port = Number(process.env.PORT || 8787);
const sockets = new Map();
const store = memoryStore();
const server = createServer({
  store,
  log: (...a) => console.log(...a),
  send: async (id, msg) => {
    const ws = sockets.get(id);
    if (!ws || ws.readyState !== 1) { const e = new Error("gone"); e.gone = true; throw e; }
    ws.send(JSON.stringify(msg));
  },
});

// Like API Gateway, handle one message at a time per connection, but many connections at once.
const wss = new WebSocketServer({ port });
wss.on("connection", (ws) => {
  const id = crypto.randomBytes(6).toString("base64url");
  sockets.set(id, ws);
  let chain = server.connect(id);
  ws.on("message", (data) => { chain = chain.then(() => server.message(id, data.toString())).catch((e) => console.error(e)); });
  ws.on("close", () => { sockets.delete(id); chain = chain.then(() => server.disconnect(id)).catch((e) => console.error(e)); });
});
wss.on("listening", () => console.log(`poker dev server on ws://localhost:${port}`));
module.exports = { wss, store };
