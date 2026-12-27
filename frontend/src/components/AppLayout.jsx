import { useEffect, useState } from "react";
import { Bell, LogOut, MessageCircle, Moon, Sun, Video, X } from "lucide-react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { useContext } from "react";
import toast from "react-hot-toast";
import { clearUser, setUser } from "../features/authSlice.js";
import { setTheme } from "../features/themeSlice.js";
import { SocketContext } from "../context/SocketContext.js";
import api from "../services/api.js";

function initials(name = "") {
  return name.split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
}

export default function AppLayout() {
  const user = useSelector(state => state.auth.user);
  const mode = useSelector(state => state.theme.mode);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { socket } = useContext(SocketContext);
  const [notifications, setNotifications] = useState([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profile, setProfile] = useState({ fullName: user.fullName, bio: user.bio || "" });

  useEffect(() => {
    api.get("/notifications")
      .then(({ data }) => setNotifications(data.data.notifications))
      .catch(() => toast.error("Couldn’t load notifications."));
  }, []);

  useEffect(() => {
    if (!socket) return undefined;
    const onNotification = notification => {
      setNotifications(current => [notification, ...current]);
      toast(`New message from ${notification.title}`, { icon: "✉️" });
    };
    socket.on("notification:new", onNotification);
    return () => socket.off("notification:new", onNotification);
  }, [socket]);

  async function logout() {
    try { await api.post("/auth/logout"); }
    catch { toast.error("Couldn’t reach the server. Your current session will expire shortly."); }
    socket?.disconnect();
    try { localStorage.setItem("nexora-session-logout", String(Date.now())); }
    catch { /* The current tab still signs out below. */ }
    dispatch(clearUser());
    navigate("/login", { replace: true });
  }

  async function toggleTheme() {
    const next = mode === "dark" ? "light" : "dark";
    dispatch(setTheme(next));
    try { await api.patch("/users/profile", { theme: next }); }
    catch { toast.error("Theme saved on this device only."); }
  }

  async function saveProfile(event) {
    event.preventDefault();
    try {
      const { data } = await api.patch("/users/profile", profile);
      dispatch(setUser(data.data.user));
      setProfileOpen(false);
      toast.success("Profile updated.");
    } catch (error) { toast.error(error.response?.data?.message || "Couldn’t update your profile."); }
  }

  async function uploadAvatar(event) {
    const image = event.target.files?.[0];
    if (!image) return;
    const body = new FormData();
    body.append("image", image);
    try {
      const { data } = await api.post("/users/avatar", body);
      dispatch(setUser(data.data.user));
      toast.success("Profile photo updated.");
    } catch (error) { toast.error(error.response?.data?.message || "Couldn’t upload that image."); }
  }

  async function markAllRead() {
    try {
      await api.patch("/notifications/read-all");
      setNotifications(current => current.map(notification => ({ ...notification, isRead: true })));
    } catch { toast.error("Couldn’t update notifications."); }
  }

  const unread = notifications.filter(notification => !notification.isRead).length;
  return (
    <div className="app-shell">
      <aside className="app-rail">
        <NavLink className="brand rail-brand" to="/app" aria-label="Nexora home"><span className="brand-mark">n</span></NavLink>
        <div className="rail-links">
          <NavLink end to="/app" className={({ isActive }) => `rail-link ${isActive ? "active" : ""}`} title="Messages"><MessageCircle size={20} /><span>Messages</span></NavLink>
          <NavLink to="/app/meetings" className={({ isActive }) => `rail-link ${isActive ? "active" : ""}`} title="Meetings"><Video size={20} /><span>Meetings</span></NavLink>
          <button className={`rail-link notification-trigger ${panelOpen ? "active" : ""}`} onClick={() => setPanelOpen(open => !open)} title="Notifications">
            <Bell size={20} /><span>Updates</span>{unread > 0 && <i className="notification-count">{unread > 9 ? "9+" : unread}</i>}
          </button>
        </div>
        <div className="rail-bottom">
          <button className="rail-link" onClick={toggleTheme} title={`Switch to ${mode === "dark" ? "light" : "dark"} theme`}>{mode === "dark" ? <Sun size={20} /> : <Moon size={20} />}<span>Appearance</span></button>
          <button className="rail-profile" onClick={() => setProfileOpen(true)} title="Edit profile">
            {user.avatar ? <img src={user.avatar} alt="" /> : <span>{initials(user.fullName)}</span>}
            <i className="online-dot" />
          </button>
        </div>
      </aside>
      <main className="workspace"><Outlet /></main>
      {panelOpen && <div className="notification-panel">
        <div className="panel-heading"><div><span className="eyebrow">YOUR UPDATES</span><h3>Notifications</h3></div><button className="icon-button" onClick={() => setPanelOpen(false)} aria-label="Close notifications"><X size={18} /></button></div>
        {unread > 0 && <button className="read-all" onClick={markAllRead}>Mark all as read</button>}
        <div className="notification-list">{notifications.length ? notifications.map(item => (
          <article className={`notification-item ${item.isRead ? "" : "unread"}`} key={item._id}>
            <span className="notification-avatar">{initials(item.title)}</span><div><strong>{item.title}</strong><p>{item.message || "You have a new update."}</p><small>{new Date(item.createdAt).toLocaleString()}</small></div>
            {!item.isRead && <button className="mark-read" aria-label="Mark as read" onClick={async () => {
              try {
                await api.patch(`/notifications/${item._id}/read`);
                setNotifications(current => current.map(value => value._id === item._id ? { ...value, isRead: true } : value));
              } catch { toast.error("Couldn’t update that notification."); }
            }} />}
          </article>
        )) : <div className="empty-note">All caught up. New updates will appear here.</div>}</div>
      </div>}
      {profileOpen && <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && setProfileOpen(false)}>
        <form className="profile-modal" onSubmit={saveProfile}>
          <div className="modal-title"><div><span className="eyebrow">YOUR ACCOUNT</span><h2>Profile & settings</h2></div><button type="button" className="icon-button" onClick={() => setProfileOpen(false)} aria-label="Close"><X size={18} /></button></div>
          <div className="profile-photo-row">
            <span className="profile-photo">{user.avatar ? <img src={user.avatar} alt="" /> : initials(user.fullName)}</span>
            <label className="button button-outline upload-label">Change photo<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={uploadAvatar} hidden /></label>
          </div>
          <label>Full name<input value={profile.fullName} onChange={event => setProfile({ ...profile, fullName: event.target.value })} minLength={2} maxLength={80} required /></label>
          <label>Email address<input value={user.email} disabled /></label>
          <label>About you<textarea value={profile.bio} onChange={event => setProfile({ ...profile, bio: event.target.value })} maxLength={160} placeholder="A little about you…" rows={3} /></label>
          <button className="button button-primary full-button">Save changes</button>
          <button type="button" className="button button-quiet full-button logout-button" onClick={logout}><LogOut size={16} /> Sign out</button>
        </form>
      </div>}
    </div>
  );
}
