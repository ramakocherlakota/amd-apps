/* The Lambda function behind the API Gateway WebSocket API: $connect, $disconnect
   and $default (every message). The game itself is in server.js and game.js. */
"use strict";
const { ApiGatewayManagementApiClient, PostToConnectionCommand } = require("@aws-sdk/client-apigatewaymanagementapi");
const { createServer } = require("./server.js");
const { dynamoStore } = require("./dynamo-store.js");

const store = dynamoStore({ table: process.env.TABLE_NAME });
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
const clients = new Map();

function managementClient(ctx) {
  const endpoint = `https://${ctx.domainName}/${ctx.stage}`;
  if (!clients.has(endpoint)) clients.set(endpoint, new ApiGatewayManagementApiClient({ endpoint }));
  return clients.get(endpoint);
}

exports.handler = async (event) => {
  const ctx = event.requestContext;
  const api = managementClient(ctx);
  const server = createServer({
    store,
    log: (...a) => console.log(...a),
    send: async (connId, msg) => {
      try {
        await api.send(new PostToConnectionCommand({ ConnectionId: connId, Data: Buffer.from(JSON.stringify(msg)) }));
      } catch (e) {
        if (e.name === "GoneException" || (e.$metadata && e.$metadata.httpStatusCode === 410)) e.gone = true;
        throw e;
      }
    },
  });

  switch (ctx.routeKey) {
    case "$connect": {
      // Browsers say which page opened the connection; only the game's own pages may.
      const headers = event.headers || {};
      const origin = headers.Origin || headers.origin || "";
      if (ALLOWED_ORIGINS.length && !ALLOWED_ORIGINS.includes(origin)) {
        console.log("refused origin", origin);
        return { statusCode: 403 };
      }
      return { statusCode: 200 };
    }
    case "$disconnect":
      await server.disconnect(ctx.connectionId);
      return { statusCode: 200 };
    default:
      await server.message(ctx.connectionId, event.body || "");
      return { statusCode: 200 };
  }
};
