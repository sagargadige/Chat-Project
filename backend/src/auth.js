import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { Session, User } from "./models.js";

const production = process.env.NODE_ENV === "production";
const accessOptions = { httpOnly: true, secure: production, sameSite: production ? "none" : "lax", path: "/" };
const refreshOptions = { ...accessOptions, path: "/api/auth" };
const digest = value => crypto.createHash("sha256").update(value).digest("hex");

export function setAuthCookies(res, accessToken, refreshToken) {
  res.cookie("nexora_access", accessToken, { ...accessOptions, maxAge: 15 * 60 * 1000 });
  res.cookie("nexora_refresh", refreshToken, { ...refreshOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });
}

export function clearAuthCookies(res) {
  res.clearCookie("nexora_access", accessOptions);
  res.clearCookie("nexora_refresh", refreshOptions);
}

export async function createSession(userId, res) {
  const refreshToken = crypto.randomBytes(48).toString("base64url");
  const session = await Session.create({
    userId,
    refreshTokenHash: digest(refreshToken),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  });
  const accessToken = jwt.sign({ sub: userId.toString(), sid: session.id }, process.env.JWT_ACCESS_SECRET, { expiresIn: "15m" });
  setAuthCookies(res, accessToken, refreshToken);
}

export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies.nexora_access;
    if (!token) return res.status(401).json({ success: false, message: "Please sign in." });
    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    if (!payload.sub || !payload.sid) return res.status(401).json({ success: false, message: "Session is no longer valid." });
    const session = await Session.findOne({
      _id: payload.sid, userId: payload.sub, revokedAt: null, expiresAt: { $gt: new Date() }
    }).select("_id");
    if (!session) return res.status(401).json({ success: false, message: "Session is no longer valid." });
    const user = await User.findById(payload.sub).select("fullName email avatar bio preferences lastSeen");
    if (!user) return res.status(401).json({ success: false, message: "Session is no longer valid." });
    req.user = user;
    req.authSessionId = session.id;
    next();
  } catch (error) {
    if (error.name === "TokenExpiredError" || error.name === "JsonWebTokenError") {
      return res.status(401).json({ success: false, message: "Please refresh your session." });
    }
    next(error);
  }
}

export const hashRefreshToken = digest;
