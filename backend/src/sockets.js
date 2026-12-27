import jwt from "jsonwebtoken";
import { Conversation, Meeting, Message, Session, User } from "./models.js";

export function registerSockets(io) {
  io.use(async (socket, next) => {
    try {
      const cookie = (socket.handshake.headers.cookie || "").split(";").map(value => value.trim())
        .find(value => value.startsWith("nexora_access="));
      if (!cookie) return next(new Error("Authentication required."));
      const token = decodeURIComponent(cookie.slice("nexora_access=".length));
      const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
      if (!payload.sub || !payload.sid) return next(new Error("Authentication required."));
      const session = await Session.findOne({
        _id: payload.sid, userId: payload.sub, revokedAt: null, expiresAt: { $gt: new Date() }
      }).select("_id");
      if (!session) return next(new Error("Authentication required."));
      const user = await User.findById(payload.sub).select("fullName");
      if (!user) return next(new Error("Authentication required."));
      socket.user = user;
      socket.authSessionId = session.id;
      next();
    } catch { next(new Error("Authentication required.")); }
  });

  const active = new Map();
  io.on("connection", socket => {
    const userId = socket.user.id;
    socket.join(`user:${userId}`);
    socket.join(`session:${socket.authSessionId}`);
    const userSockets = active.get(userId) || new Set();
    userSockets.add(socket.id);
    active.set(userId, userSockets);
    if (userSockets.size === 1) socket.broadcast.emit("presence:update", { userId, online: true });
    socket.emit("presence:list", { users: Array.from(active.keys()) });

    socket.on("conversation:join", async (conversationId, ack = () => {}) => {
      try {
        const conversation = await Conversation.findOne({ _id: conversationId, participants: userId }).select("_id");
        if (!conversation) return ack({ success: false, message: "Conversation not found." });
        socket.join(conversation.id);
        const changed = await Message.find({ conversationId, receiverId: userId, status: "sent" }).select("_id senderId");
        if (changed.length) {
          const now = new Date();
          await Message.updateMany({ _id: { $in: changed.map(item => item._id) } }, { status: "delivered", deliveredAt: now });
          for (const senderId of new Set(changed.map(item => item.senderId.toString()))) {
            io.to(`user:${senderId}`).emit("message:delivered", { conversationId, messageIds: changed.map(item => item._id.toString()), deliveredAt: now });
          }
        }
        ack({ success: true });
      } catch { ack({ success: false, message: "Could not join conversation." }); }
    });
    socket.on("conversation:leave", async (conversationId, ack = () => {}) => {
      try {
        if (!await Conversation.exists({ _id: conversationId, participants: userId })) {
          return ack({ success: false, message: "Conversation not found." });
        }
        socket.leave(String(conversationId));
        ack({ success: true });
      } catch { ack({ success: false, message: "Could not leave conversation." }); }
    });

    for (const event of ["typing:start", "typing:stop"]) {
      socket.on(event, async ({ conversationId } = {}) => {
        try {
          if (await Conversation.exists({ _id: conversationId, participants: userId })) {
            socket.to(String(conversationId)).emit(event, { conversationId, userId, fullName: socket.user.fullName });
          }
        } catch (error) { console.error(`Socket ${event} failed:`, error); }
      });
    }

    socket.on("meeting:join", async ({ meetingCode } = {}, ack = () => {}) => {
      try {
        const meeting = await Meeting.findOne({ meetingCode, meetingStatus: "active" });
        if (!meeting) return ack({ success: false, message: "Meeting is unavailable." });
        const room = `meeting:${meetingCode}`;
        const roomSockets = io.sockets.adapter.rooms.get(room);
        const capacity = Math.max(2, Math.min(4, Number(process.env.MAX_MEETING_PARTICIPANTS) || 4));
        if (roomSockets && roomSockets.size >= capacity && !roomSockets.has(socket.id)) {
          return ack({ success: false, message: `This meeting is limited to ${capacity} participants.` });
        }
        await Meeting.updateOne({ _id: meeting._id }, { $addToSet: { authorizedParticipants: userId } });
        const participants = roomSockets ? Array.from(roomSockets).map(id => ({
          socketId: id,
          userId: io.sockets.sockets.get(id)?.user.id,
          fullName: io.sockets.sockets.get(id)?.user.fullName
        })) : [];
        socket.join(room);
        socket.to(room).emit("meeting:user-joined", { socketId: socket.id, userId, fullName: socket.user.fullName });
        ack({ success: true, participants, self: { socketId: socket.id, userId, fullName: socket.user.fullName } });
      } catch { ack({ success: false, message: "Could not join meeting." }); }
    });
    socket.on("meeting:leave", ({ meetingCode } = {}, ack = () => {}) => {
      const room = `meeting:${meetingCode}`;
      if (io.sockets.adapter.rooms.get(room)?.has(socket.id)) {
        socket.leave(room);
        socket.to(room).emit("meeting:user-left", { socketId: socket.id, userId });
      }
      ack({ success: true });
    });

    for (const event of ["webrtc:offer", "webrtc:answer", "webrtc:ice-candidate"]) {
      socket.on(event, ({ meetingCode, targetSocketId, ...payload } = {}) => {
        const members = io.sockets.adapter.rooms.get(`meeting:${meetingCode}`);
        if (!members?.has(socket.id) || !members.has(targetSocketId)) return;
        io.to(targetSocketId).emit(event, { ...payload, fromSocketId: socket.id, userId, fullName: socket.user.fullName });
      });
    }

    socket.on("meeting:media-status", ({ meetingCode, audio, video, sharing } = {}) => {
      const room = `meeting:${meetingCode}`;
      if (io.sockets.adapter.rooms.get(room)?.has(socket.id)) {
        socket.to(room).emit("meeting:media-status", { userId, audio, video, sharing });
      }
    });

    socket.on("meeting:message", async ({ meetingCode, text, clientMessageId } = {}, ack = () => {}) => {
      try {
        const room = `meeting:${meetingCode}`;
        if (!io.sockets.adapter.rooms.get(room)?.has(socket.id) || typeof text !== "string" || !text.trim() ||
          text.length > 1000 || typeof clientMessageId !== "string" || !clientMessageId || clientMessageId.length > 100) {
          return ack({ success: false, message: "Could not send meeting message." });
        }
        const meeting = await Meeting.findOne({ meetingCode, meetingStatus: "active" });
        if (!meeting) return ack({ success: false, message: "Meeting has ended." });
        const message = await Message.findOneAndUpdate(
          { meetingId: meeting._id, senderId: userId, clientMessageId },
          { $setOnInsert: { meetingId: meeting._id, senderId: userId, clientMessageId, text: text.trim() } },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        const data = {
          message: {
            _id: message.id,
            text: message.text,
            createdAt: message.createdAt,
            senderId: { _id: userId, fullName: socket.user.fullName }
          }
        };
        io.to(room).emit("meeting:message", data);
        ack({ success: true, ...data });
      } catch { ack({ success: false, message: "Could not send meeting message." }); }
    });

    socket.on("disconnecting", () => {
      for (const room of socket.rooms) {
        if (room.startsWith("meeting:")) socket.to(room).emit("meeting:user-left", { socketId: socket.id, userId });
      }
    });

    socket.on("disconnect", async () => {
      const current = active.get(userId);
      current?.delete(socket.id);
      if (!current?.size) {
        active.delete(userId);
        const lastSeen = new Date();
        try { await User.updateOne({ _id: userId }, { lastSeen }); }
        catch (error) { console.error("Could not save last-seen status:", error); }
        socket.broadcast.emit("presence:update", { userId, online: false, lastSeen });
      }
    });
  });
  io.on("error", error => console.error("Socket.IO error:", error));
}
