/* Games and connections kept in one DynamoDB table.

   Items (partition key "pk"):
     game#CODE  { version, expires, data }   data is the game record as JSON
     conn#ID    { code, seat, expires }       which game and seat a connection is in
   "expires" (seconds) is the table's TTL attribute: DynamoDB deletes old items itself.
   Saving a game only succeeds if its version hasn't changed since it was read. */
"use strict";
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, GetCommand, PutCommand, DeleteCommand } = require("@aws-sdk/lib-dynamodb");
const { Conflict } = require("./server.js");

const CONN_EXPIRE_S = 3 * 3600;   // API Gateway closes connections after two hours anyway

function dynamoStore({ table, client }) {
  const db = DynamoDBDocumentClient.from(client || new DynamoDBClient({}));
  const nowS = () => Math.floor(Date.now() / 1000);
  return {
    async getGame(code) {
      if (!/^[A-Z0-9]{1,12}$/.test(code)) return null;
      const r = await db.send(new GetCommand({ TableName: table, Key: { pk: "game#" + code }, ConsistentRead: true }));
      if (!r.Item) return null;
      const game = JSON.parse(r.Item.data);
      game.version = r.Item.version;
      return game;
    },
    async putGame(game, expected) {
      const version = (expected === null ? 0 : expected) + 1;
      const cond = expected === null
        ? { ConditionExpression: "attribute_not_exists(pk)" }
        : { ConditionExpression: "version = :v", ExpressionAttributeValues: { ":v": expected } };
      try {
        await db.send(new PutCommand({
          TableName: table,
          Item: { pk: "game#" + game.code, version, expires: game.expires, data: JSON.stringify(Object.assign({}, game, { version })) },
          ...cond,
        }));
      } catch (e) {
        if (e.name === "ConditionalCheckFailedException") throw new Conflict("version");
        throw e;
      }
      game.version = version;
    },
    async getConn(id) {
      const r = await db.send(new GetCommand({ TableName: table, Key: { pk: "conn#" + id } }));
      return r.Item ? { code: r.Item.code, seat: r.Item.seat } : null;
    },
    async putConn(id, data) {
      await db.send(new PutCommand({ TableName: table, Item: { pk: "conn#" + id, code: data.code, seat: data.seat, expires: nowS() + CONN_EXPIRE_S } }));
    },
    async deleteConn(id) {
      await db.send(new DeleteCommand({ TableName: table, Key: { pk: "conn#" + id } }));
    },
  };
}

module.exports = { dynamoStore };
