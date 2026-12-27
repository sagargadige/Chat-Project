import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import http from "node:http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { createApp } from "../src/app.js";

let server;
let baseUrl;

before(async () => {
  process.env.CLIENT_URL = "http://client.test";
  server = http.createServer(createApp(express, cors, helmet, cookieParser));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

test("health endpoint returns a successful status", async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, data: { status: "ok" } });
});

test("protected conversation routes reject requests without a session", async () => {
  const response = await fetch(`${baseUrl}/api/conversations`);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).success, false);
});

test("state-changing requests reject an unexpected browser origin", async () => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://untrusted.example" },
    body: JSON.stringify({ email: "someone@example.com", password: "example-password" })
  });
  assert.equal(response.status, 403);
});
