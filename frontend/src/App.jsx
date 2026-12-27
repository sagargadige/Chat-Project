import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { io } from "socket.io-client";
import { useDispatch, useSelector } from "react-redux";
import { clearUser, setUser } from "./features/authSlice.js";
import { setTheme } from "./features/themeSlice.js";
import api, { refreshSession } from "./services/api.js";
import { SocketContext } from "./context/SocketContext.js";
import AuthPage from "./pages/AuthPage.jsx";
import LandingPage from "./pages/LandingPage.jsx";
import AppLayout from "./components/AppLayout.jsx";
import MessengerPage from "./pages/MessengerPage.jsx";
import MeetingsPage from "./pages/MeetingsPage.jsx";
import MeetingRoomPage from "./pages/MeetingRoomPage.jsx";

function Protected({ children }) {
  const { user, ready } = useSelector(state => state.auth);
  if (!ready) return <div className="page-loading"><span className="spinner" />Preparing your workspace</div>;
  return user ? children : <Navigate to="/login" replace />;
}

export default function App() {
  const dispatch = useDispatch();
  const user = useSelector(state => state.auth.user);
  const mode = useSelector(state => state.theme.mode);
  const [socket, setSocket] = useState(null);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [socketVersion, setSocketVersion] = useState(0);
  const socketRefreshPending = useRef(false);

  useEffect(() => {
    api.get("/auth/me")
      .then(({ data }) => {
        dispatch(setUser(data.data.user));
        if (data.data.user.preferences?.theme) dispatch(setTheme(data.data.user.preferences.theme));
      })
      .catch(() => dispatch(clearUser()));
  }, [dispatch]);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  useEffect(() => {
    const refreshSocket = () => setSocketVersion(version => version + 1);
    const syncOtherTabs = event => {
      if (event.key === "nexora-session-refresh") refreshSocket();
      if (event.key === "nexora-session-logout") dispatch(clearUser());
    };
    window.addEventListener("nexora:session-refreshed", refreshSocket);
    window.addEventListener("storage", syncOtherTabs);
    return () => {
      window.removeEventListener("nexora:session-refreshed", refreshSocket);
      window.removeEventListener("storage", syncOtherTabs);
    };
  }, [dispatch]);

  useEffect(() => {
    if (!user) {
      setSocket(null);
      setOnlineUsers([]);
      return undefined;
    }
    const connection = io(import.meta.env.VITE_SOCKET_URL || "http://localhost:5000", { withCredentials: true });
    connection.on("presence:list", ({ users }) => setOnlineUsers(users.filter(id => id !== user._id)));
    connection.on("presence:update", update => setOnlineUsers(current => {
      if (update.userId === user._id) return current;
      const next = new Set(current);
      if (update.online) next.add(update.userId);
      else next.delete(update.userId);
      return Array.from(next);
    }));
    connection.on("connect_error", error => {
      if (error.message !== "Authentication required." || socketRefreshPending.current) return;
      socketRefreshPending.current = true;
      refreshSession()
        .catch(() => dispatch(clearUser()))
        .finally(() => { socketRefreshPending.current = false; });
    });
    setSocket(connection);
    return () => connection.disconnect();
  }, [user?._id, socketVersion, dispatch]);

  const socketContext = useMemo(() => ({ socket, onlineUsers }), [socket, onlineUsers]);
  return (
    <SocketContext.Provider value={socketContext}>
      <Routes>
        <Route path="/" element={user ? <Navigate to="/app" replace /> : <LandingPage />} />
        <Route path="/login" element={user ? <Navigate to="/app" replace /> : <AuthPage />} />
        <Route path="/register" element={user ? <Navigate to="/app" replace /> : <AuthPage register />} />
        <Route path="/app" element={<Protected><AppLayout /></Protected>}>
          <Route index element={<MessengerPage />} />
          <Route path="meetings" element={<MeetingsPage />} />
        </Route>
        <Route path="/meet/:code" element={<Protected><MeetingRoomPage /></Protected>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </SocketContext.Provider>
  );
}
