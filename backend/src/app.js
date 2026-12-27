import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { clearAuthCookies, createSession, hashRefreshToken, requireAuth } from "./auth.js";
import { getAllowedClientOrigins } from "./config.js";
import { Conversation, Meeting, Message, Notification, Session, User } from "./models.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, done) => {
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) {
      return done(new Error("Choose a JPG, PNG, GIF, or WebP image."));
    }
    done(null, true);
  }
});
const safeUser = user => ({
  _id: user._id,
  fullName: user.fullName,
  email: user.email,
  avatar: user.avatar,
  bio: user.bio,
  lastSeen: user.lastSeen,
  preferences: user.preferences
});
const validId = value => /^[a-f\d]{24}$/i.test(String(value || ""));
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function supportedImage(buffer) {
  if (!buffer || buffer.length < 12) return false;
  const png = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  const gif = buffer.subarray(0, 3).toString() === "GIF";
  const webp = buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP";
  return png || jpeg || gif || webp;
}

async function saveCloudImage(file) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ folder: "nexora", resource_type: "image" }, (error, result) => {
      if (error) reject(error);
      else resolve(result.secure_url);
    });
    stream.end(file.buffer);
  });
}

async function notifyMessage(io, { recipientId, senderId, senderName, message, conversationId }) {
  if (io.sockets.adapter.rooms.has(conversationId)) return;
  const filter = { userId: recipientId, relatedResourceId: message._id, notificationType: "message" };
  const exists = await Notification.exists(filter);
  let notification;
  try {
    notification = await Notification.findOneAndUpdate(filter, {
      $setOnInsert: {
        senderId,
        title: senderName,
        message: message.messageType === "image" ? "Shared a photo" : message.text.slice(0, 120)
      }
    }, { upsert: true, new: true, setDefaultsOnInsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return;
  }
  if (!exists) io.to(`user:${recipientId}`).emit("notification:new", notification);
}

export function createApp(express, cors, helmet, cookieParser) {
  const app = express();
  const clientOrigins = getAllowedClientOrigins();
  app.use(helmet());
  app.use(cors({ origin: Array.from(clientOrigins), credentials: true }));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers.origin && !clientOrigins.has(req.headers.origin)) {
      return res.status(403).json({ success: false, message: "Request origin is not allowed." });
    }
    next();
  });
  app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 50 }));

  app.get("/api/health", (_req, res) => res.json({ success: true, data: { status: "ok" } }));

  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const { fullName, email, password } = req.body;
      if (typeof fullName !== "string" || fullName.trim().length < 2 || fullName.trim().length > 80) {
        return res.status(400).json({ success: false, message: "Name must be between 2 and 80 characters." });
      }
      if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ success: false, message: "Enter a valid email address." });
      }
      if (typeof password !== "string" || password.length < 8 || password.length > 72) {
        return res.status(400).json({ success: false, message: "Password must be at least 8 characters." });
      }
      const normalizedEmail = email.toLowerCase().trim();
      if (await User.exists({ email: normalizedEmail })) {
        return res.status(409).json({ success: false, message: "An account with that email already exists." });
      }
      const user = await User.create({
        fullName: fullName.trim(),
        email: normalizedEmail,
        passwordHash: await bcrypt.hash(password, 12)
      });
      await createSession(user._id, res);
      res.status(201).json({ success: true, message: "Welcome to Nexora.", data: { user: safeUser(user) } });
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ success: false, message: "An account with that email already exists." });
      next(error);
    }
  });

  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const { email, password } = req.body;
      const user = await User.findOne({ email: String(email || "").toLowerCase().trim() }).select("+passwordHash");
      if (!user || !(await bcrypt.compare(String(password || ""), user.passwordHash))) {
        return res.status(401).json({ success: false, message: "Email or password is incorrect." });
      }
      await createSession(user._id, res);
      res.json({ success: true, message: "Signed in successfully.", data: { user: safeUser(user) } });
    } catch (error) { next(error); }
  });

  app.post("/api/auth/refresh", async (req, res, next) => {
    try {
      const token = req.cookies.nexora_refresh;
      if (!token) return res.status(401).json({ success: false, message: "Please sign in again." });
      const oldSession = await Session.findOne({
        refreshTokenHash: hashRefreshToken(token), revokedAt: null, expiresAt: { $gt: new Date() }
      });
      if (!oldSession) {
        clearAuthCookies(res);
        return res.status(401).json({ success: false, message: "Session expired. Please sign in again." });
      }
      oldSession.revokedAt = new Date();
      await oldSession.save();
      const oldSessionId = oldSession.id;
      await createSession(oldSession.userId, res);
      const user = await User.findById(oldSession.userId);
      res.json({ success: true, data: { user: safeUser(user) } });
      setImmediate(() => req.app.get("io").in(`session:${oldSessionId}`).disconnectSockets(true));
    } catch (error) { next(error); }
  });

  app.post("/api/auth/logout", async (req, res, next) => {
    try {
      const token = req.cookies.nexora_refresh;
      if (token) {
        const session = await Session.findOneAndUpdate(
          { refreshTokenHash: hashRefreshToken(token), revokedAt: null },
          { revokedAt: new Date() },
          { new: true }
        );
        if (session) req.app.get("io").in(`session:${session.id}`).disconnectSockets(true);
      }
      clearAuthCookies(res);
      res.json({ success: true, message: "Signed out." });
    } catch (error) { next(error); }
  });
  app.get("/api/auth/me", requireAuth, (req, res) =>
    res.json({ success: true, data: { user: safeUser(req.user) } }));

  app.patch("/api/auth/change-password", requireAuth, async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body;
      const user = await User.findById(req.user._id).select("+passwordHash");
      if (!await bcrypt.compare(String(currentPassword || ""), user.passwordHash)) {
        return res.status(400).json({ success: false, message: "Current password is incorrect." });
      }
      if (typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 72) {
        return res.status(400).json({ success: false, message: "New password must be at least 8 characters." });
      }
      user.passwordHash = await bcrypt.hash(newPassword, 12);
      await user.save();
      await Session.updateMany({ userId: user._id, revokedAt: null }, { revokedAt: new Date() });
      req.app.get("io").in(`user:${user.id}`).disconnectSockets(true);
      clearAuthCookies(res);
      res.json({ success: true, message: "Password updated. Sign in again on your devices." });
    } catch (error) { next(error); }
  });

  app.get("/api/users", requireAuth, async (req, res, next) => {
    try {
      const users = await User.find({ _id: { $ne: req.user._id } })
        .select("fullName email avatar bio lastSeen").sort({ fullName: 1 }).limit(200);
      res.json({ success: true, data: { users } });
    } catch (error) { next(error); }
  });
  app.get("/api/users/search", requireAuth, async (req, res, next) => {
    try {
      const query = String(req.query.q || "").trim().slice(0, 60);
      const users = query ? await User.find({
        _id: { $ne: req.user._id },
        fullName: { $regex: escapeRegex(query), $options: "i" }
      }).select("fullName email avatar lastSeen").limit(30) : [];
      res.json({ success: true, data: { users } });
    } catch (error) { next(error); }
  });
  app.patch("/api/users/profile", requireAuth, async (req, res, next) => {
    try {
      const updates = {};
      if (req.body.fullName !== undefined) {
        if (typeof req.body.fullName !== "string" || req.body.fullName.trim().length < 2 || req.body.fullName.trim().length > 80) {
          return res.status(400).json({ success: false, message: "Name must be between 2 and 80 characters." });
        }
        updates.fullName = req.body.fullName.trim();
      }
      if (req.body.bio !== undefined) {
        if (typeof req.body.bio !== "string" || req.body.bio.length > 160) {
          return res.status(400).json({ success: false, message: "About text must be 160 characters or fewer." });
        }
        updates.bio = req.body.bio.trim();
      }
      if (req.body.theme !== undefined) {
        if (!["dark", "light"].includes(req.body.theme)) return res.status(400).json({ success: false, message: "Theme must be dark or light." });
        updates["preferences.theme"] = req.body.theme;
      }
      if (!Object.keys(updates).length) return res.status(400).json({ success: false, message: "Provide a profile field to update." });
      const user = await User.findByIdAndUpdate(req.user._id, { $set: updates }, { new: true, runValidators: true });
      res.json({ success: true, data: { user: safeUser(user) } });
    } catch (error) { next(error); }
  });
  app.post("/api/users/avatar", requireAuth, upload.single("image"), async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ success: false, message: "Choose an image to upload." });
      if (!supportedImage(req.file.buffer)) return res.status(400).json({ success: false, message: "The selected file is not a supported image." });
      if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
        return res.status(503).json({ success: false, message: "Image uploads are not configured on this server." });
      }
      const avatar = await saveCloudImage(req.file);
      const user = await User.findByIdAndUpdate(req.user._id, { avatar }, { new: true });
      res.json({ success: true, data: { user: safeUser(user) } });
    } catch (error) { next(error); }
  });

  app.get("/api/conversations", requireAuth, async (req, res, next) => {
    try {
      const conversations = await Conversation.find({ participants: req.user._id })
        .populate("participants", "fullName email avatar lastSeen")
        .populate({ path: "lastMessage", select: "text messageType imageUrl senderId createdAt status" })
        .sort({ lastActivity: -1 });
      const unread = await Message.aggregate([
        { $match: { conversationId: { $in: conversations.map(item => item._id) }, receiverId: req.user._id, status: { $ne: "seen" } } },
        { $group: { _id: "$conversationId", count: { $sum: 1 } } }
      ]);
      const unreadByConversation = new Map(unread.map(item => [item._id.toString(), item.count]));
      res.json({
        success: true,
        data: { conversations: conversations.map(item => ({ ...item.toObject(), unreadCount: unreadByConversation.get(item.id) || 0 })) }
      });
    } catch (error) { next(error); }
  });
  app.post("/api/conversations", requireAuth, async (req, res, next) => {
    try {
      const otherId = String(req.body.userId || "");
      if (!validId(otherId) || otherId === req.user.id || !await User.exists({ _id: otherId })) {
        return res.status(400).json({ success: false, message: "Choose a valid user to start a conversation." });
      }
      const directConversationKey = [req.user.id, otherId].sort().join(":");
      const conversation = await Conversation.findOneAndUpdate(
        { directConversationKey },
        { $setOnInsert: { participants: [req.user._id, otherId], directConversationKey } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
      ).populate("participants", "fullName email avatar lastSeen")
        .populate({ path: "lastMessage", select: "text messageType imageUrl senderId createdAt status" });
      res.json({ success: true, data: { conversation } });
    } catch (error) { next(error); }
  });
  app.get("/api/conversations/:id/messages", requireAuth, async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid conversation." });
      const conversation = await Conversation.findOne({ _id: req.params.id, participants: req.user._id });
      if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found." });
      const filter = { conversationId: conversation._id };
      if (req.query.before && !Number.isNaN(Date.parse(req.query.before))) filter.createdAt = { $lt: new Date(req.query.before) };
      const messages = await Message.find(filter).sort({ createdAt: -1 }).limit(50).lean();
      res.json({ success: true, data: { messages: messages.reverse() } });
    } catch (error) { next(error); }
  });
  app.patch("/api/conversations/:id/seen", requireAuth, async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid conversation." });
      const conversation = await Conversation.findOne({ _id: req.params.id, participants: req.user._id });
      if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found." });
      const now = new Date();
      const seen = await Message.updateMany(
        { conversationId: conversation._id, receiverId: req.user._id, status: { $ne: "seen" } },
        { status: "seen", seenAt: now }
      );
      req.app.get("io").to(conversation.id).emit("message:seen", { conversationId: conversation.id, userId: req.user.id, seenAt: now });
      res.json({ success: true, data: { modifiedCount: seen.modifiedCount, seenAt: now } });
    } catch (error) { next(error); }
  });
  app.post("/api/messages", requireAuth, async (req, res, next) => {
    try {
      const { conversationId, clientMessageId, text } = req.body;
      if (!validId(conversationId) || typeof text !== "string" || !text.trim() || text.length > 4000 ||
        typeof clientMessageId !== "string" || !clientMessageId || clientMessageId.length > 100) {
        return res.status(400).json({ success: false, message: "Message text and a valid conversation are required." });
      }
      const conversation = await Conversation.findOne({ _id: conversationId, participants: req.user._id });
      if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found." });
      const receiverId = conversation.participants.find(id => id.toString() !== req.user.id);
      const message = await Message.findOneAndUpdate(
        { conversationId, senderId: req.user._id, clientMessageId },
        { $setOnInsert: { conversationId, senderId: req.user._id, receiverId, clientMessageId, text: text.trim(), messageType: "text", status: "sent" } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      conversation.lastMessage = message._id;
      conversation.lastActivity = message.createdAt;
      await conversation.save();
      const populated = await Message.findById(message._id).populate("senderId", "fullName avatar");
      const io = req.app.get("io");
      io.to(conversationId).emit("message:new", { message: populated, conversationId });
      io.to(`user:${receiverId}`).emit("conversation:update", { conversationId });
      await notifyMessage(io, { recipientId: receiverId, senderId: req.user._id, senderName: req.user.fullName, message, conversationId });
      res.status(201).json({ success: true, data: { message: populated } });
    } catch (error) {
      if (error.code === 11000) {
        const existing = await Message.findOne({
          conversationId: req.body.conversationId,
          senderId: req.user._id,
          clientMessageId: req.body.clientMessageId
        }).populate("senderId", "fullName avatar");
        if (existing) return res.status(200).json({ success: true, data: { message: existing } });
      }
      next(error);
    }
  });
  app.post("/api/messages/upload", requireAuth, upload.single("image"), async (req, res, next) => {
    try {
      if (!validId(req.body.conversationId)) return res.status(400).json({ success: false, message: "Choose a valid conversation." });
      const conversation = await Conversation.findOne({ _id: req.body.conversationId, participants: req.user._id });
      if (!conversation) return res.status(404).json({ success: false, message: "Conversation not found." });
      if (!req.file) return res.status(400).json({ success: false, message: "Choose an image to send." });
      if (!supportedImage(req.file.buffer)) return res.status(400).json({ success: false, message: "The selected file is not a supported image." });
      if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
        return res.status(503).json({ success: false, message: "Image uploads are not configured on this server." });
      }
      const imageUrl = await saveCloudImage(req.file);
      const clientMessageId = req.body.clientMessageId || crypto.randomUUID();
      const receiverId = conversation.participants.find(id => id.toString() !== req.user.id);
      const message = await Message.create({
        conversationId: conversation._id, senderId: req.user._id, receiverId, clientMessageId,
        imageUrl, messageType: "image", status: "sent"
      });
      conversation.lastMessage = message._id;
      conversation.lastActivity = message.createdAt;
      await conversation.save();
      const populated = await Message.findById(message._id).populate("senderId", "fullName avatar");
      const io = req.app.get("io");
      io.to(conversation.id).emit("message:new", { message: populated, conversationId: conversation.id });
      io.to(`user:${receiverId}`).emit("conversation:update", { conversationId: conversation.id });
      await notifyMessage(io, { recipientId: receiverId, senderId: req.user._id, senderName: req.user.fullName, message, conversationId: conversation.id });
      res.status(201).json({ success: true, data: { message: populated } });
    } catch (error) { next(error); }
  });

  app.post("/api/meetings", requireAuth, async (req, res, next) => {
    try {
      let meetingCode;
      do { meetingCode = crypto.randomBytes(9).toString("base64url"); }
      while (await Meeting.exists({ meetingCode }));
      const meeting = await Meeting.create({
        meetingCode,
        hostId: req.user._id,
        title: typeof req.body.title === "string" ? req.body.title.trim().slice(0, 100) || "Quick meeting" : "Quick meeting",
        authorizedParticipants: [req.user._id],
        startedAt: new Date()
      });
      res.status(201).json({ success: true, data: { meeting } });
    } catch (error) { next(error); }
  });
  app.get("/api/meetings/history", requireAuth, async (req, res, next) => {
    try {
      const meetings = await Meeting.find({ authorizedParticipants: req.user._id }).sort({ createdAt: -1 }).limit(20);
      res.json({ success: true, data: { meetings } });
    } catch (error) { next(error); }
  });
  app.get("/api/meetings/:code", requireAuth, async (req, res, next) => {
    try {
      const meeting = await Meeting.findOne({ meetingCode: req.params.code }).populate("hostId", "fullName avatar");
      if (!meeting) return res.status(404).json({ success: false, message: "Meeting not found." });
      if (meeting.meetingStatus !== "active") return res.status(410).json({ success: false, message: "This meeting has ended." });
      res.json({ success: true, data: { meeting } });
    } catch (error) { next(error); }
  });
  app.post("/api/meetings/:code/join", requireAuth, async (req, res, next) => {
    try {
      const meeting = await Meeting.findOne({ meetingCode: req.params.code, meetingStatus: "active" });
      if (!meeting) return res.status(404).json({ success: false, message: "This meeting does not exist or has ended." });
      const room = `meeting:${meeting.meetingCode}`;
      const roomMembers = req.app.get("io").sockets.adapter.rooms.get(room);
      const capacity = Math.max(2, Math.min(4, Number(process.env.MAX_MEETING_PARTICIPANTS) || 4));
      if (roomMembers && roomMembers.size >= capacity && !meeting.authorizedParticipants.some(id => id.equals(req.user._id))) {
        return res.status(409).json({ success: false, message: `This meeting is limited to ${capacity} participants.` });
      }
      await Meeting.updateOne({ _id: meeting._id }, { $addToSet: { authorizedParticipants: req.user._id } });
      res.json({ success: true, data: { meeting } });
    } catch (error) { next(error); }
  });
  app.post("/api/meetings/:code/leave", requireAuth, async (req, res, next) => {
    try {
      const meeting = await Meeting.findOne({ meetingCode: req.params.code });
      if (!meeting) return res.status(404).json({ success: false, message: "Meeting not found." });
      if (!meeting.authorizedParticipants.some(id => id.equals(req.user._id))) {
        return res.status(403).json({ success: false, message: "You are not a participant in this meeting." });
      }
      res.json({ success: true });
    } catch (error) { next(error); }
  });
  app.patch("/api/meetings/:code/end", requireAuth, async (req, res, next) => {
    try {
      const meeting = await Meeting.findOne({ meetingCode: req.params.code, hostId: req.user._id, meetingStatus: "active" });
      if (!meeting) return res.status(403).json({ success: false, message: "Only the host can end an active meeting." });
      meeting.meetingStatus = "ended";
      meeting.endedAt = new Date();
      await meeting.save();
      const room = `meeting:${meeting.meetingCode}`;
      req.app.get("io").to(room).emit("meeting:ended");
      req.app.get("io").in(room).socketsLeave(room);
      res.json({ success: true });
    } catch (error) { next(error); }
  });
  app.get("/api/meetings/:code/messages", requireAuth, async (req, res, next) => {
    try {
      const meeting = await Meeting.findOne({ meetingCode: req.params.code, authorizedParticipants: req.user._id });
      if (!meeting) return res.status(403).json({ success: false, message: "You are not a participant in this meeting." });
      const messages = await Message.find({ meetingId: meeting._id }).sort({ createdAt: -1 }).limit(50).populate("senderId", "fullName avatar");
      res.json({ success: true, data: { messages: messages.reverse() } });
    } catch (error) { next(error); }
  });

  app.get("/api/notifications", requireAuth, async (req, res, next) => {
    try {
      const notifications = await Notification.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(30);
      res.json({ success: true, data: { notifications } });
    } catch (error) { next(error); }
  });
  app.patch("/api/notifications/read-all", requireAuth, async (req, res, next) => {
    try {
      await Notification.updateMany({ userId: req.user._id, isRead: false }, { isRead: true });
      res.json({ success: true });
    } catch (error) { next(error); }
  });
  app.patch("/api/notifications/:id/read", requireAuth, async (req, res, next) => {
    try {
      const notification = await Notification.findOneAndUpdate({ _id: req.params.id, userId: req.user._id }, { isRead: true }, { new: true });
      if (!notification) return res.status(404).json({ success: false, message: "Notification not found." });
      res.json({ success: true, data: { notification } });
    } catch (error) { next(error); }
  });

  app.use("/api", (_req, res) => res.status(404).json({ success: false, message: "API route not found." }));
  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) return res.status(400).json({ success: false, message: "Image must be 5 MB or smaller." });
    if (err.message?.startsWith("Choose a JPG")) return res.status(400).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: "Something went wrong. Please try again." });
  });
  return app;
}
