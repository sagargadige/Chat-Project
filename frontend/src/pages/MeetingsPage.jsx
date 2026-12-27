import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, Check, Copy, Link2, Plus, Video } from "lucide-react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import api from "../services/api.js";

export default function MeetingsPage() {
  const [history, setHistory] = useState([]);
  const [code, setCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    api.get("/meetings/history")
      .then(({ data }) => setHistory(data.data.meetings))
      .catch(() => toast.error("Couldn’t load meeting history."));
  }, []);

  async function createMeeting() {
    setCreating(true);
    try {
      const { data } = await api.post("/meetings");
      navigate(`/meet/${data.data.meeting.meetingCode}`);
    } catch (error) { toast.error(error.response?.data?.message || "Couldn’t create a meeting."); }
    finally { setCreating(false); }
  }

  function joinMeeting(event) {
    event.preventDefault();
    const meetingCode = code.trim().replace(/.*\/meet\//, "").replace(/\/$/, "");
    if (!meetingCode) return toast.error("Add a meeting code or link first.");
    setJoining(true);
    api.get(`/meetings/${encodeURIComponent(meetingCode)}`)
      .then(() => navigate(`/meet/${encodeURIComponent(meetingCode)}`))
      .catch(error => toast.error(error.response?.data?.message || "That meeting couldn’t be found."))
      .finally(() => setJoining(false));
  }

  async function copyLink(meetingCode) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/meet/${meetingCode}`);
      toast.success("Meeting link copied.");
    } catch { toast.error("Couldn’t copy the meeting link."); }
  }

  return (
    <div className="meetings-page">
      <header className="page-title"><div><span className="eyebrow">MAKE TIME FOR EACH OTHER</span><h1>Meetings</h1><p>Say hello face to face, from wherever you are.</p></div><div className="title-decoration"><Video size={25} /></div></header>
      <section className="meeting-hero">
        <div className="meeting-hero-copy"><span className="eyebrow">A ROOM OF YOUR OWN</span><h2>Bring your people<br />a little closer.</h2><p>Create a secure room, send the link, and meet right here in your browser. Up to four people can join.</p><button className="button button-primary button-large" onClick={createMeeting} disabled={creating}>{creating ? <><span className="spinner small" /> Making a room…</> : <><Plus size={18} /> Create a meeting</>}</button></div>
        <div className="meeting-visual" aria-hidden="true"><div className="meeting-visual-orbit" /><div className="video-tile illustration-tile tile-one"><span className="avatar avatar-large avatar-purple" /><i className="tile-sound">•••</i></div><div className="video-tile illustration-tile tile-two"><span className="avatar avatar-large avatar-blue" /><i className="tile-sound">•••</i></div><div className="call-spark">✦</div><div className="call-bar"><span /><span /><span /><b><Video size={15} /></b></div></div>
      </section>
      <section className="join-panel"><div className="join-icon"><Link2 size={20} /></div><div className="join-copy"><h3>Joining someone?</h3><p>Paste a room link or enter its meeting code.</p></div><form onSubmit={joinMeeting}><input value={code} onChange={event => setCode(event.target.value)} placeholder="Enter meeting code or link" aria-label="Meeting code" /><button className="button button-primary" disabled={joining}>{joining ? "Checking…" : <>Join room <ArrowRight size={16} /></>}</button></form></section>
      <section className="history-section"><div className="history-title"><div><span className="eyebrow">YOUR ROOMS</span><h2>Recent meetings</h2></div><span className="history-count">{history.length} {history.length === 1 ? "meeting" : "meetings"}</span></div>
        {history.length ? <div className="history-list">{history.map(meeting => <article className="history-row" key={meeting._id}><span className="history-icon"><CalendarDays size={18} /></span><div className="history-details"><strong>{meeting.title || "Quick meeting"}</strong><small>{new Date(meeting.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} · {meeting.meetingStatus === "active" ? "Room open" : "Ended"}</small></div><code>{meeting.meetingCode}</code><button className="icon-button" onClick={() => copyLink(meeting.meetingCode)} aria-label="Copy meeting link"><Copy size={17} /></button><button className="button button-outline" disabled={meeting.meetingStatus !== "active"} onClick={() => navigate(`/meet/${meeting.meetingCode}`)}>{meeting.meetingStatus === "active" ? "Rejoin" : "Ended"}</button></article>)}</div> : <div className="history-empty"><span className="empty-calendar"><CalendarDays size={22} /></span><strong>No meetings just yet</strong><span>Your recent rooms will be waiting here.</span></div>}
      </section>
      <div className="meeting-footnote"><Check size={15} /> Camera and microphone are only requested when you choose to join a room.</div>
    </div>
  );
}
