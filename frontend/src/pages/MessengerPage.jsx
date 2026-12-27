import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, MessageCircle, MoreHorizontal, Paperclip, Search, Send, Smile, Video, X } from "lucide-react";
import toast from "react-hot-toast";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import { SocketContext } from "../context/SocketContext.js";
import api from "../services/api.js";

const userIdOf = value => String(value?._id || value || "");
const initials = name => (name || "?").split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
const emojiSet = ["😀", "😂", "🥰", "👍", "🎉", "❤️", "✨", "🙌", "😊", "🤔", "🔥", "🙏"];
const formatDay = value => {
  const date = new Date(value);
  if (date.toDateString() === new Date().toDateString()) return "Today";
  if (date.toDateString() === new Date(Date.now() - 86400000).toDateString()) return "Yesterday";
  return date.toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" });
};

function UserAvatar({ user, online, size = "" }) {
  return <span className={`avatar ${size} ${online ? "avatar-online" : ""}`}>{user?.avatar ? <img src={user.avatar} alt="" /> : initials(user?.fullName)}{online && <i className="online-dot" />}</span>;
}

function MessageText({ text }) {
  return String(text).split(/(https?:\/\/[^\s]+)/g).map((part, index) =>
    /^https?:\/\//.test(part)
      ? <a className="message-link" href={part} target="_blank" rel="noreferrer" key={index}>{part}</a>
      : part
  );
}

export default function MessengerPage() {
  const currentUser = useSelector(state => state.auth.user);
  const navigate = useNavigate();
  const { socket, onlineUsers } = useContext(SocketContext);
  const [users, setUsers] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [search, setSearch] = useState("");
  const [queryUsers, setQueryUsers] = useState([]);
  const [text, setText] = useState("");
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [typing, setTyping] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [imagePreview, setImagePreview] = useState(null);
  const [sending, setSending] = useState(false);
  const fileInput = useRef(null);
  const listRef = useRef(null);
  const typingStopTimer = useRef(null);
  const typingIndicatorTimer = useRef(null);
  const typingActive = useRef(false);
  const scrollSnapshot = useRef(null);

  const loadData = useCallback(async () => {
    try {
      const [userResult, conversationResult] = await Promise.all([api.get("/users"), api.get("/conversations")]);
      setUsers(userResult.data.data.users);
      setConversations(conversationResult.data.data.conversations);
    } catch (error) { toast.error(error.response?.data?.message || "Couldn’t load your conversations."); }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (!search.trim()) { setQueryUsers([]); return; }
      try {
        const { data } = await api.get("/users/search", { params: { q: search.trim() } });
        setQueryUsers(data.data.users);
      } catch { toast.error("Couldn’t search people."); }
    }, 220);
    return () => clearTimeout(timer);
  }, [search]);

  const conversationByUser = useMemo(() => {
    const map = new Map();
    conversations.forEach(conversation => {
      const other = conversation.participants.find(participant => userIdOf(participant) !== currentUser._id);
      if (other) map.set(userIdOf(other), conversation);
    });
    return map;
  }, [conversations, currentUser._id]);

  const displayUsers = useMemo(() => {
    const source = search.trim() ? queryUsers : users;
    return [...source].sort((a, b) => {
      const ca = conversationByUser.get(a._id);
      const cb = conversationByUser.get(b._id);
      if (ca && cb) return new Date(cb.lastActivity) - new Date(ca.lastActivity);
      return ca ? -1 : cb ? 1 : a.fullName.localeCompare(b.fullName);
    });
  }, [search, queryUsers, users, conversationByUser]);

  const openUser = useCallback(async target => {
    const existing = conversationByUser.get(target._id);
    try {
      const conversation = existing || (await api.post("/conversations", { userId: target._id })).data.data.conversation;
      setSelected({ conversation, person: target });
      if (!existing) loadData();
    } catch (error) { toast.error(error.response?.data?.message || "Couldn’t start a conversation."); }
  }, [conversationByUser, loadData]);

  useEffect(() => {
    const conversationId = selected?.conversation?._id;
    if (!conversationId) { setMessages([]); return undefined; }
    let active = true;
    setLoadingMessages(true);
    setHasMore(false);
    api.get(`/conversations/${conversationId}/messages`).then(({ data }) => {
      if (!active) return;
      setMessages(data.data.messages);
      setHasMore(data.data.messages.length === 50);
      socket?.emit("conversation:join", conversationId);
      api.patch(`/conversations/${conversationId}/seen`)
        .then(loadData)
        .catch(() => toast.error("Couldn’t update the read receipt."));
    }).catch(error => toast.error(error.response?.data?.message || "Couldn’t load messages."))
      .finally(() => active && setLoadingMessages(false));
    return () => {
      active = false;
      clearTimeout(typingStopTimer.current);
      typingActive.current = false;
      socket?.emit("typing:stop", { conversationId });
      if (socket) socket.emit("conversation:leave", conversationId);
    };
  }, [selected?.conversation?._id, socket]);

  useEffect(() => {
    if (!socket) return undefined;
    const onMessage = ({ message, conversationId }) => {
      if (selected?.conversation?._id === conversationId) {
        setMessages(current => current.some(item => item._id === message._id || item.clientMessageId === message.clientMessageId)
          ? current.map(item => item.clientMessageId === message.clientMessageId ? message : item)
          : [...current, message]);
        if (userIdOf(message.senderId) !== currentUser._id) api.patch(`/conversations/${conversationId}/seen`).catch(() => {});
      }
      loadData();
    };
    const onTyping = event => {
      if (event.conversationId !== selected?.conversation?._id) return;
      setTyping(event.fullName || "Someone");
      clearTimeout(typingIndicatorTimer.current);
      typingIndicatorTimer.current = setTimeout(() => setTyping(""), 1700);
    };
    const onTypingStop = event => {
      if (event.conversationId === selected?.conversation?._id) {
        clearTimeout(typingIndicatorTimer.current);
        setTyping("");
      }
    };
    const onDelivered = ({ conversationId, messageIds }) => {
      if (conversationId !== selected?.conversation?._id) return;
      const ids = new Set(messageIds);
      setMessages(current => current.map(message => ids.has(message._id) ? { ...message, status: "delivered" } : message));
    };
    const onSeen = ({ conversationId, userId }) => {
      if (conversationId === selected?.conversation?._id) setMessages(current => current.map(message =>
        userIdOf(message.senderId) === currentUser._id && userIdOf(message.receiverId) === userId
          ? { ...message, status: "seen" }
          : message));
    };
    const onConversationUpdate = () => loadData();
    socket.on("message:new", onMessage);
    socket.on("typing:start", onTyping);
    socket.on("typing:stop", onTypingStop);
    socket.on("message:delivered", onDelivered);
    socket.on("message:seen", onSeen);
    socket.on("conversation:update", onConversationUpdate);
    return () => {
      socket.off("message:new", onMessage);
      socket.off("typing:start", onTyping);
      socket.off("typing:stop", onTypingStop);
      socket.off("message:delivered", onDelivered);
      socket.off("message:seen", onSeen);
      socket.off("conversation:update", onConversationUpdate);
      clearTimeout(typingIndicatorTimer.current);
    };
  }, [socket, selected?.conversation?._id, currentUser._id, loadData]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (scrollSnapshot.current) {
      list.scrollTop = scrollSnapshot.current.top + (list.scrollHeight - scrollSnapshot.current.height);
      scrollSnapshot.current = null;
    } else list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
  }, [messages, typing]);

  async function loadOlderMessages() {
    if (!selected || !messages.length || loadingOlder) return;
    const list = listRef.current;
    if (list) scrollSnapshot.current = { height: list.scrollHeight, top: list.scrollTop };
    setLoadingOlder(true);
    try {
      const { data } = await api.get(`/conversations/${selected.conversation._id}/messages`, {
        params: { before: messages[0].createdAt }
      });
      setMessages(current => [...data.data.messages, ...current]);
      setHasMore(data.data.messages.length === 50);
    } catch (error) {
      scrollSnapshot.current = null;
      toast.error(error.response?.data?.message || "Couldn’t load older messages.");
    } finally { setLoadingOlder(false); }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !selected || sending) return;
    setText("");
    setSending(true);
    const clientMessageId = crypto.randomUUID();
    const temporary = { _id: clientMessageId, clientMessageId, senderId: currentUser._id, text: trimmed, status: "pending", createdAt: new Date().toISOString() };
    setMessages(current => [...current, temporary]);
    try {
      const { data } = await api.post("/messages", { conversationId: selected.conversation._id, clientMessageId, text: trimmed });
      if (data.data.message) setMessages(current => current.map(message => message._id === clientMessageId || message.clientMessageId === clientMessageId ? data.data.message : message));
      else setMessages(current => current.filter(message => message._id !== clientMessageId));
      loadData();
    } catch (error) {
      setMessages(current => current.map(message => message._id === clientMessageId ? { ...message, status: "failed" } : message));
      toast.error(error.response?.data?.message || "Message didn’t send. Try again.");
    } finally { setSending(false); }
  }

  async function retryMessage(message) {
    setMessages(current => current.map(item => item._id === message._id ? { ...item, status: "pending" } : item));
    try {
      const { data } = await api.post("/messages", {
        conversationId: selected.conversation._id,
        clientMessageId: message.clientMessageId,
        text: message.text
      });
      setMessages(current => current.map(item => item._id === message._id ? data.data.message : item));
    } catch (error) {
      setMessages(current => current.map(item => item._id === message._id ? { ...item, status: "failed" } : item));
      toast.error(error.response?.data?.message || "Message didn’t send. Try again.");
    }
  }

  async function sendImage(file) {
    if (!file || !selected) return;
    if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) return toast.error("Choose an image up to 5 MB.");
    const body = new FormData();
    body.append("image", file);
    body.append("conversationId", selected.conversation._id);
    body.append("clientMessageId", crypto.randomUUID());
    setSending(true);
    try {
      const { data } = await api.post("/messages/upload", body, { headers: { "Content-Type": "multipart/form-data" } });
      setMessages(current => current.some(item => item._id === data.data.message._id) ? current : [...current, data.data.message]);
      loadData();
    } catch (error) { toast.error(error.response?.data?.message || "Couldn’t upload that image."); }
    finally { setSending(false); setImagePreview(null); }
  }

  function updateText(event) {
    setText(event.target.value);
    if (selected && socket) {
      if (!typingActive.current && event.target.value) {
        socket.emit("typing:start", { conversationId: selected.conversation._id });
        typingActive.current = true;
      }
      clearTimeout(typingStopTimer.current);
      typingStopTimer.current = setTimeout(() => {
        socket.emit("typing:stop", { conversationId: selected.conversation._id });
        typingActive.current = false;
      }, 900);
    }
  }

  async function startMeeting() {
    if (!selected?.person) return;
    try {
      const { data } = await api.post("/meetings", { title: `Call with ${selected.person.fullName}` });
      const meeting = data.data.meeting;
      const url = `${window.location.origin}/meet/${meeting.meetingCode}`;
      await api.post("/messages", {
        conversationId: selected.conversation._id,
        clientMessageId: crypto.randomUUID(),
        text: `I’m inviting you to a Nexora video meeting. Join here: ${url}`
      });
      navigator.clipboard?.writeText(url).then(() => toast.success("Meeting invitation sent and link copied.")).catch(() => toast.success("Meeting invitation sent."));
      navigate(`/meet/${meeting.meetingCode}`);
    } catch (error) { toast.error(error.response?.data?.message || "Couldn’t create or send the meeting invitation."); }
  }

  const conversationList = displayUsers;
  const selectedPersonId = selected?.person?._id;
  return (
    <div className={`messenger ${selected ? "has-selection" : ""}`}>
      <section className="people-column">
        <div className="column-heading"><div><span className="eyebrow">YOUR SPACE</span><h1>Messages<span className="heading-count">{displayUsers.length}</span></h1></div><button className="icon-button round-button" onClick={() => document.querySelector(".people-search input")?.focus()} aria-label="Find a person"><MessageCircle size={18} /></button></div>
        <div className="people-search"><Search size={17} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Find someone…" aria-label="Search users" />{search && <button className="icon-button" onClick={() => setSearch("")} aria-label="Clear search"><X size={15} /></button>}</div>
        <div className="people-label">{search ? "SEARCH RESULTS" : "PEOPLE"} <span>{displayUsers.length}</span></div>
        <div className="people-list">
          {conversationList.map(person => {
            const conversation = conversationByUser.get(person._id);
            const preview = conversation?.lastMessage;
            const isOnline = onlineUsers.includes(person._id);
            return <button key={person._id} className={`person-row ${person._id === selectedPersonId ? "selected" : ""}`} onClick={() => openUser(person)}>
              <UserAvatar user={person} online={isOnline} />
              <span className="person-info"><strong>{person.fullName}</strong><small>{preview ? preview.messageType === "image" ? "▧ Photo" : preview.text : person.bio || person.email}</small></span>
              <span className="person-trailing">{conversation && <small>{new Date(conversation.lastActivity).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>}{conversation?.unreadCount > 0 && <i className="unread-badge">{conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}</i>}<MoreHorizontal size={16} /></span>
            </button>;
          })}
          {!displayUsers.length && <div className="empty-note">{search ? "No people found. Try another name." : "No one else has joined yet."}</div>}
        </div>
        <div className="people-footer"><span className="online-dot" /> {onlineUsers.length} {onlineUsers.length === 1 ? "person" : "people"} online</div>
      </section>
      <section className="chat-column">
        {selected ? <>
          <header className="chat-header">
            <button className="icon-button chat-back" onClick={() => setSelected(null)} aria-label="Back to people"><ArrowLeft size={19} /></button>
            <UserAvatar user={selected.person} online={onlineUsers.includes(selected.person._id)} />
            <div className="chat-peer"><strong>{selected.person.fullName}</strong><small className={onlineUsers.includes(selected.person._id) ? "" : "offline"}>{onlineUsers.includes(selected.person._id) ? "Online now" : selected.person.lastSeen ? `Last seen ${new Date(selected.person.lastSeen).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}` : "Offline"}</small></div>
            <div className="chat-header-actions"><button className="icon-button call-button" onClick={startMeeting} title="Start a video meeting"><Video size={19} /></button><button className="icon-button" title="Conversation details"><MoreHorizontal size={20} /></button></div>
          </header>
          <div className="chat-messages" ref={listRef}>
            <div className="conversation-start"><span className="avatar avatar-large">{selected.person.avatar ? <img src={selected.person.avatar} alt="" /> : initials(selected.person.fullName)}</span><strong>{selected.person.fullName}</strong><small>{selected.person.bio || "A new conversation starts here."}</small><div className="privacy-chip"><span className="online-dot" /> {onlineUsers.includes(selected.person._id) ? "Here now" : "Available to chat"}</div></div>
            {loadingMessages && <div className="message-loading"><span className="spinner small" /> Loading your messages…</div>}
            {!loadingMessages && hasMore && <button className="load-older" onClick={loadOlderMessages} disabled={loadingOlder}>{loadingOlder ? "Loading…" : "Load earlier messages"}</button>}
            {!loadingMessages && messages.map((message, index) => {
              const own = userIdOf(message.senderId) === currentUser._id;
              const isNewDay = !index || new Date(message.createdAt).toDateString() !== new Date(messages[index - 1].createdAt).toDateString();
              return <div className="message-entry" key={message._id}>
                {isNewDay && <div className="day-separator"><span>{formatDay(message.createdAt)}</span></div>}
                <article className={`message-row ${own ? "own" : ""}`}>
                  {!own && <span className="message-avatar">{selected.person.avatar ? <img src={selected.person.avatar} alt="" /> : initials(selected.person.fullName)}</span>}
                  <div className="message-content">{message.messageType === "image" && <a className="message-image" href={message.imageUrl} target="_blank" rel="noreferrer"><img src={message.imageUrl} alt="Shared image" /></a>}
                    {message.text && <div className="message-bubble"><MessageText text={message.text} /></div>}
                    <small className="message-meta">{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}{own && <span className={`receipt ${message.status}`}>{message.status === "seen" ? "✓✓ Seen" : message.status === "delivered" ? "✓✓" : message.status === "pending" ? "Sending…" : message.status === "failed" ? "Failed" : "✓"}</span>}</small>
                    {own && message.status === "failed" && <button className="retry-message" onClick={() => retryMessage(message)}>Retry</button>}
                  </div>
                </article>
              </div>;
            })}
            {typing && <div className="typing-line"><span className="typing-balls"><i /><i /><i /></span>{typing} is typing</div>}
          </div>
          <div className="composer-wrap">
            {emojiOpen && <div className="emoji-popover">{emojiSet.map(emoji => <button key={emoji} onClick={() => { setText(current => current + emoji); setEmojiOpen(false); }}>{emoji}</button>)}</div>}
            {imagePreview && <div className="image-preview"><img src={imagePreview.url} alt="Preview" /><span>{imagePreview.name}</span><button className="icon-button" onClick={() => { URL.revokeObjectURL(imagePreview.url); setImagePreview(null); }} aria-label="Remove image"><X size={15} /></button><button className="button button-primary" disabled={sending} onClick={() => sendImage(imagePreview.file)}>{sending ? "Uploading…" : "Send photo"}</button></div>}
            <form className="composer" onSubmit={sendMessage}>
              <button type="button" className="icon-button composer-tool" onClick={() => setEmojiOpen(open => !open)} title="Add emoji"><Smile size={19} /></button>
              <button type="button" className="icon-button composer-tool" onClick={() => fileInput.current?.click()} title="Attach image"><Paperclip size={18} /></button>
              <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={event => {
                const file = event.target.files?.[0];
                if (file) setImagePreview({ file, name: file.name, url: URL.createObjectURL(file) });
                event.target.value = "";
              }} />
              <input className="message-input" value={text} onChange={updateText} placeholder={`Write to ${selected.person.fullName.split(" ")[0]}…`} aria-label="Message" maxLength={4000} />
              <button type="submit" className="send-button" disabled={!text.trim() || sending} aria-label="Send message"><Send size={17} /></button>
            </form>
            <div className="composer-hint">A good conversation can start with anything.</div>
          </div>
        </> : <div className="chat-empty"><div className="empty-illustration"><MessageCircle size={36} /><span>✦</span></div><span className="eyebrow">A LITTLE SPACE TO CONNECT</span><h2>Good things start with hello.</h2><p>Choose someone from your people list and let the conversation begin.</p><div className="empty-pills"><span><Image size={14} /> Share photos</span><span><Video size={14} /> Meet face to face</span></div></div>}
      </section>
    </div>
  );
}
