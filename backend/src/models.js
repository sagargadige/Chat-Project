import mongoose from "mongoose";

const { Schema, model } = mongoose;

const userSchema = new Schema({
  fullName: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  avatar: { type: String, default: "" },
  bio: { type: String, default: "", maxlength: 160 },
  lastSeen: { type: Date, default: Date.now },
  preferences: { theme: { type: String, enum: ["dark", "light"], default: "dark" } }
}, { timestamps: true });

const sessionSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  refreshTokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, expires: 0 },
  revokedAt: { type: Date, default: null }
}, { timestamps: true });

const conversationSchema = new Schema({
  participants: [{ type: Schema.Types.ObjectId, ref: "User", required: true }],
  directConversationKey: { type: String, required: true, unique: true },
  lastMessage: { type: Schema.Types.ObjectId, ref: "Message", default: null },
  lastActivity: { type: Date, default: Date.now }
}, { timestamps: true });
conversationSchema.index({ participants: 1 });

const messageSchema = new Schema({
  conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", index: true },
  meetingId: { type: Schema.Types.ObjectId, ref: "Meeting", index: true },
  senderId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  receiverId: { type: Schema.Types.ObjectId, ref: "User" },
  clientMessageId: { type: String, required: true },
  messageType: { type: String, enum: ["text", "image"], default: "text" },
  text: { type: String, default: "", maxlength: 4000 },
  imageUrl: { type: String, default: "" },
  status: { type: String, enum: ["sent", "delivered", "seen"], default: "sent" },
  deliveredAt: Date,
  seenAt: Date
}, { timestamps: true });
messageSchema.index({ conversationId: 1, createdAt: -1 });
messageSchema.index({ conversationId: 1, receiverId: 1, status: 1 });
messageSchema.index({ meetingId: 1, createdAt: -1 });
messageSchema.index(
  { conversationId: 1, senderId: 1, clientMessageId: 1 },
  { unique: true, partialFilterExpression: { conversationId: { $exists: true } } }
);
messageSchema.index(
  { meetingId: 1, senderId: 1, clientMessageId: 1 },
  { unique: true, partialFilterExpression: { meetingId: { $exists: true } } }
);

const meetingSchema = new Schema({
  meetingCode: { type: String, required: true, unique: true, index: true },
  hostId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  title: { type: String, default: "Quick meeting", maxlength: 100 },
  authorizedParticipants: [{ type: Schema.Types.ObjectId, ref: "User" }],
  meetingStatus: { type: String, enum: ["active", "ended"], default: "active" },
  startedAt: Date,
  endedAt: Date
}, { timestamps: true });

const notificationSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  senderId: { type: Schema.Types.ObjectId, ref: "User" },
  notificationType: { type: String, default: "message" },
  title: { type: String, required: true },
  message: { type: String, default: "" },
  relatedResourceId: Schema.Types.ObjectId,
  isRead: { type: Boolean, default: false }
}, { timestamps: true });
notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, relatedResourceId: 1, notificationType: 1 }, { unique: true, sparse: true });

export const User = model("User", userSchema);
export const Session = model("Session", sessionSchema);
export const Conversation = model("Conversation", conversationSchema);
export const Message = model("Message", messageSchema);
export const Meeting = model("Meeting", meetingSchema);
export const Notification = model("Notification", notificationSchema);
