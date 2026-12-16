// Run with: node server/poker/test/aws.test.js (after npm install in server/poker)
// The Lambda handler and DynamoDB store, against fake AWS services.
const assert = require("assert");
const { mockClient } = require("aws-sdk-client-mock");
const { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand } = require("@aws-sdk/lib-dynamodb");
const { ApiGatewayManagementApiClient, PostToConnectionCommand } = require("@aws-sdk/client-apigatewaymanagementapi");

process.env.TABLE_NAME = "poker-test";
process.env.ALLOWED_ORIGINS = "https://ramakocherlakota.github.io,http://localhost:8765";
process.env.AWS_REGION = "us-east-1";

// A fake table that honors the two conditions the store uses.
const items = new Map();
const db = mockClient(DynamoDBDocumentClient);
const failed = () => Object.assign(new Error("failed"), { name: "ConditionalCheckFailedException" });
db.on(GetCommand).callsFake((i) => ({ Item: items.has(i.Key.pk) ? JSON.parse(JSON.stringify(items.get(i.Key.pk))) : undefined }));
db.on(PutCommand).callsFake((i) => {
  const cur = items.get(i.Item.pk);
  if (i.ConditionExpression === "attribute_not_exists(pk)" && cur) throw failed();
  if (i.ConditionExpression === "version = :v" && (!cur || cur.version !== i.ExpressionAttributeValues[":v"])) throw failed();
  items.set(i.Item.pk, JSON.parse(JSON.stringify(i.Item)));
  return {};
});
db.on(DeleteCommand).callsFake((i) => { items.delete(i.Key.pk); return {}; });

// Fake API Gateway: remembers what each connection was sent; "dead" ones are gone.
const inbox = {};
const dead = new Set();
const gw = mockClient(ApiGatewayManagementApiClient);
gw.on(PostToConnectionCommand).callsFake((i) => {
  if (dead.has(i.ConnectionId)) throw Object.assign(new Error("gone"), { name: "GoneException" });
  (inbox[i.ConnectionId] = inbox[i.ConnectionId] || []).push(JSON.parse(Buffer.from(i.Data).toString()));
  return {};
});

const { handler } = require("../handler.js");
const ev = (routeKey, connectionId, body, headers) => ({
  requestContext: { routeKey, connectionId, domainName: "abc.execute-api.us-east-1.amazonaws.com", stage: "prod" },
  body: body && JSON.stringify(Object.assign({ protocol: 1 }, body)), headers,
});
const last = (id) => inbox[id][inbox[id].length - 1];

(async () => {
  // Only the game's own pages may connect.
  assert.equal((await handler(ev("$connect", "a", null, { Origin: "https://evil.example" }))).statusCode, 403);
  assert.equal((await handler(ev("$connect", "a", null, { Origin: "https://ramakocherlakota.github.io" }))).statusCode, 200);

  await handler(ev("$default", "a", { op: "create", name: "Rama", computers: 1 }));
  const j = last("a");
  assert.equal(j.op, "joined");
  const item = items.get("game#" + j.code);
  assert.equal(item.version, 1);
  assert.ok(item.expires > Date.now() / 1000 + 3600);
  assert.ok(!item.data.includes(j.token));
  assert.deepEqual({ code: items.get("conn#a").code, seat: items.get("conn#a").seat }, { code: j.code, seat: 0 });

  await handler(ev("$connect", "b", null, { origin: "http://localhost:8765" }));
  await handler(ev("$default", "b", { op: "join", code: j.code.toLowerCase(), name: "Sam" }));
  const jb = last("b");
  assert.equal(jb.seat, 1);
  assert.equal(last("a").op, "lobby");
  assert.equal(last("a").lobby.seats.length, 2);

  await handler(ev("$default", "a", { op: "start", code: j.code, token: j.token }));
  assert.equal(last("a").op, "frames");
  assert.equal(last("b").op, "frames");
  assert.equal(items.get("game#" + j.code).version, 3);

  // Someone else saved in between: the store refuses, and the server retries on the new version.
  const { dynamoStore } = require("../dynamo-store.js");
  const { Conflict } = require("../server.js");
  const store = dynamoStore({ table: "poker-test" });
  const g = await store.getGame(j.code);
  await store.putGame(g, g.version);
  await assert.rejects(() => store.putGame(g, 3), Conflict);
  assert.equal(await store.getGame("not a code!"), null);

  // A dropped connection is cleaned up when a send to it fails.
  dead.add("b");
  const v = last("a").frames.slice(-1)[0].view;
  const mover = v.toAct === 0 ? { id: "a", token: j.token } : { id: "b", token: jb.token };
  await handler(ev("$default", mover.id, { op: "act", code: j.code, token: mover.token, action: { type: "fold" } }));
  assert.equal(items.has("conn#b"), false);
  assert.deepEqual(JSON.parse(items.get("game#" + j.code).data).seats[1].conns, []);
  await handler(ev("$disconnect", "a"));
  assert.equal(items.has("conn#a"), false);

  // Messages that aren't understood get a polite error, not a crash.
  await handler(ev("$default", "c", null));
  assert.equal(last("c").code, "bad");
  console.log("aws tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
