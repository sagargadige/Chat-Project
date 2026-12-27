import "dotenv/config";
import http from "node:http";
import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { Server } from "socket.io";
import { createApp } from "./app.js";
import { getAllowedClientOrigins } from "./config.js";
import { registerSockets } from "./sockets.js";
import crypto from "node:crypto";

if (!process.env.NODE_ENV) process.env.NODE_ENV = "development";
if (process.env.NODE_ENV !== "production") {
  process.env.MONGODB_URI ||= "mongodb://127.0.0.1:27017/nexora";
  if (!process.env.JWT_ACCESS_SECRET) {
    process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString("hex");
    console.warn("Using a temporary development JWT secret; configure JWT_ACCESS_SECRET to keep sessions across restarts.");
  }
}
for (const name of ["MONGODB_URI", "JWT_ACCESS_SECRET"]) {
  if (!process.env[name]) throw new Error(`Missing required environment variable: ${name}`);
}

await mongoose.connect(process.env.MONGODB_URI);
const app = createApp(express, cors, helmet, cookieParser);
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: Array.from(getAllowedClientOrigins()), credentials: true }
});
app.set("io", io);
registerSockets(io);

const port = process.env.PORT || 5000;
server.listen(port, () => console.log(`Nexora API listening on ${port}`));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    await mongoose.disconnect();
    server.close(() => process.exit(0));
  });
}
