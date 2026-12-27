import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
  withCredentials: true,
  headers: { "Content-Type": "application/json" }
});

let refreshRequest;

function notifySessionRefresh() {
  try { localStorage.setItem("nexora-session-refresh", String(Date.now())); }
  catch { /* The in-tab event still refreshes the current socket. */ }
  window.dispatchEvent(new Event("nexora:session-refreshed"));
}

export function refreshSession() {
  if (!refreshRequest) {
    const request = async () => {
      try {
        return await axios.get(`${api.defaults.baseURL}/auth/me`, { withCredentials: true });
      } catch (error) {
        if (error.response?.status !== 401) throw error;
        const response = await axios.post(`${api.defaults.baseURL}/auth/refresh`, {}, { withCredentials: true });
        notifySessionRefresh();
        return response;
      }
    };
    const lockedRequest = () => {
      if (navigator.locks?.request) return navigator.locks.request("nexora-refresh-session", request);
      return request();
    };
    refreshRequest = lockedRequest().finally(() => { refreshRequest = null; });
  }
  return refreshRequest;
}

api.interceptors.response.use(response => response, async error => {
  const original = error.config;
  const isAuthRoute = ["/auth/login", "/auth/register", "/auth/refresh", "/auth/logout"].some(path => original?.url?.startsWith(path));
  if (error.response?.status !== 401 || original?._retried || isAuthRoute) throw error;
  original._retried = true;
  try {
    await refreshSession();
    return api(original);
  } catch (refreshError) { throw refreshError; }
});

export default api;
