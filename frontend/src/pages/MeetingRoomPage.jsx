import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, Copy, MessageCircle, Mic, MicOff, MonitorUp, MoreHorizontal, PhoneOff, Send, Users, Video, VideoOff, X } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { useSelector } from "react-redux";
import toast from "react-hot-toast";
import { SocketContext } from "../context/SocketContext.js";
import api from "../services/api.js";

const rtcConfig = {
  iceServers: [{ urls: import.meta.env.VITE_STUN_URL || "stun:stun.l.google.com:19302" }]
};
const idOf = value => String(value?._id || value || "");
const initials = name => (name || "?").split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();

function MediaTile({ stream, name, avatar, muted = false, local = false, micOn = true, videoOn = true, sharing = false }) {
  const videoRef = useRef(null);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream || null;
  }, [stream]);
  return <article className={`media-tile ${local ? "local-tile" : ""} ${sharing ? "sharing-tile" : ""}`}>
    {videoOn && stream?.getVideoTracks().length ? <video ref={videoRef} autoPlay playsInline muted={muted} /> : <div className="tile-avatar">{avatar ? <img src={avatar} alt="" /> : <span>{initials(name)}</span>}</div>}
    <div className="tile-caption"><span>{local ? "You" : name}{sharing ? " · sharing screen" : ""}</span><i className={micOn ? "mic-indicator" : "mic-indicator muted"}>{micOn ? <Mic size={13} /> : <MicOff size={13} />}</i></div>
  </article>;
}

export default function MeetingRoomPage() {
  const { code } = useParams();
  const navigate = useNavigate();
  const currentUser = useSelector(state => state.auth.user);
  const { socket } = useContext(SocketContext);
  const [meeting, setMeeting] = useState(null);
  const [joined, setJoined] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [sharedStream, setSharedStream] = useState(null);
  const [remoteStreams, setRemoteStreams] = useState({});
  const [participants, setParticipants] = useState([]);
  const [mediaStatus, setMediaStatus] = useState({});
  const [chatOpen, setChatOpen] = useState(false);
  const [unreadChat, setUnreadChat] = useState(0);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [chatText, setChatText] = useState("");
  const [elapsed, setElapsed] = useState("00:00");
  const localVideo = useRef(null);
  const localStream = useRef(null);
  const displayStream = useRef(null);
  const peers = useRef(new Map());
  const earlyCandidates = useRef(new Map());
  const chatEnd = useRef(null);
  const chatOpenRef = useRef(false);
  chatOpenRef.current = chatOpen;

  const closePeer = useCallback(socketId => {
    const peer = peers.current.get(socketId);
    if (peer) {
      peer.pc.close();
      peers.current.delete(socketId);
    }
    earlyCandidates.current.delete(socketId);
    setRemoteStreams(current => {
      const next = { ...current };
      delete next[socketId];
      return next;
    });
    setParticipants(current => current.filter(person => person.socketId !== socketId));
  }, []);

  const createPeer = useCallback((socketId, meetingCode) => {
    const existing = peers.current.get(socketId);
    if (existing) return existing;
    const pc = new RTCPeerConnection(rtcConfig);
    const peer = { pc, pendingCandidates: earlyCandidates.current.get(socketId) || [] };
    earlyCandidates.current.delete(socketId);
    peers.current.set(socketId, peer);
    const stream = localStream.current;
    stream?.getTracks().forEach(track => {
      const outgoingTrack = track.kind === "video" && displayStream.current
        ? displayStream.current.getVideoTracks()[0] || track
        : track;
      pc.addTrack(outgoingTrack, stream);
    });
    pc.ontrack = event => {
      const stream = event.streams[0];
      if (stream) setRemoteStreams(current => ({ ...current, [socketId]: stream }));
    };
    pc.onicecandidate = event => {
      if (event.candidate) socket?.emit("webrtc:ice-candidate", {
        meetingCode, targetSocketId: socketId, candidate: event.candidate
      });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") {
        toast.error("Connection to a participant was lost. Check your network or rejoin.", { id: `peer-${socketId}` });
      }
    };
    return peer;
  }, [socket]);

  const sendOffer = useCallback(async (socketId, meetingCode) => {
    const { pc } = createPeer(socketId, meetingCode);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit("webrtc:offer", { meetingCode, targetSocketId: socketId, description: pc.localDescription });
  }, [createPeer, socket]);

  useEffect(() => {
    let active = true;
    api.get(`/meetings/${encodeURIComponent(code)}`)
      .then(({ data }) => active && setMeeting(data.data.meeting))
      .catch(error => { toast.error(error.response?.data?.message || "This meeting is unavailable."); navigate("/app/meetings", { replace: true }); });
    return () => { active = false; };
  }, [code, navigate]);

  useEffect(() => {
    if (!meeting?.createdAt) return undefined;
    const started = Date.now();
    const timer = setInterval(() => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      setElapsed(`${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`);
    }, 1000);
    return () => clearInterval(timer);
  }, [meeting?.createdAt]);

  useEffect(() => {
    if (!socket || !joined || !meeting) return undefined;
    const meetingCode = meeting.meetingCode;
    const onUserJoined = ({ socketId, userId, fullName }) => {
      setParticipants(current => current.some(person => person.socketId === socketId) ? current : [...current, { socketId, userId, fullName }]);
    };
    const onUserLeft = ({ socketId, userId }) => {
      if (socketId) closePeer(socketId);
      else setParticipants(current => current.filter(person => person.userId !== userId));
    };
    const onOffer = async ({ fromSocketId, description }) => {
      try {
        const { pc, pendingCandidates } = createPeer(fromSocketId, meetingCode);
        await pc.setRemoteDescription(description);
        for (const candidate of pendingCandidates.splice(0)) await pc.addIceCandidate(candidate);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("webrtc:answer", { meetingCode, targetSocketId: fromSocketId, description: pc.localDescription });
      } catch (error) { toast.error("Couldn’t connect to a meeting participant."); }
    };
    const onAnswer = async ({ fromSocketId, description }) => {
      try {
        const peer = peers.current.get(fromSocketId);
        if (!peer) {
          const candidates = earlyCandidates.current.get(fromSocketId) || [];
          candidates.push(candidate);
          earlyCandidates.current.set(fromSocketId, candidates);
          return;
        }
        await peer.pc.setRemoteDescription(description);
        for (const candidate of peer.pendingCandidates.splice(0)) await peer.pc.addIceCandidate(candidate);
      } catch { toast.error("The video connection could not be completed."); }
    };
    const onCandidate = async ({ fromSocketId, candidate }) => {
      try {
        const peer = peers.current.get(fromSocketId);
        if (!peer) return;
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(candidate);
        else peer.pendingCandidates.push(candidate);
      } catch { /* A candidate may become obsolete during a reconnect. */ }
    };
    const onMediaStatus = status => setMediaStatus(current => ({ ...current, [status.userId]: status }));
    const onMeetingMessage = ({ message }) => {
      setMessages(current => current.some(item => item._id === message._id) ? current : [...current, message]);
      if (!chatOpenRef.current) setUnreadChat(current => current + 1);
    };
    const onMeetingEnded = () => {
      toast("The host ended this meeting.");
      cleanupMedia();
      navigate("/app/meetings", { replace: true });
    };
    socket.on("meeting:user-joined", onUserJoined);
    socket.on("meeting:user-left", onUserLeft);
    socket.on("webrtc:offer", onOffer);
    socket.on("webrtc:answer", onAnswer);
    socket.on("webrtc:ice-candidate", onCandidate);
    socket.on("meeting:media-status", onMediaStatus);
    socket.on("meeting:message", onMeetingMessage);
    socket.on("meeting:ended", onMeetingEnded);
    return () => {
      socket.off("meeting:user-joined", onUserJoined);
      socket.off("meeting:user-left", onUserLeft);
      socket.off("webrtc:offer", onOffer);
      socket.off("webrtc:answer", onAnswer);
      socket.off("webrtc:ice-candidate", onCandidate);
      socket.off("meeting:media-status", onMediaStatus);
      socket.off("meeting:message", onMeetingMessage);
      socket.off("meeting:ended", onMeetingEnded);
    };
  }, [socket, joined, meeting, createPeer, closePeer, navigate]);

  function cleanupMedia() {
    displayStream.current?.getTracks().forEach(track => track.stop());
    displayStream.current = null;
    localStream.current?.getTracks().forEach(track => track.stop());
    localStream.current = null;
    for (const peer of peers.current.values()) peer.pc.close();
    peers.current.clear();
    setRemoteStreams({});
  }

  async function joinMeeting() {
    if (!navigator.mediaDevices?.getUserMedia) return toast.error("Camera and microphone access needs a supported browser and HTTPS.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      localStream.current = stream;
      setSharedStream(stream);
      setMediaReady(true);
      const result = await new Promise(resolve => socket.emit("meeting:join", { meetingCode: meeting.meetingCode }, resolve));
      if (!result?.success) {
        cleanupMedia();
        setMediaReady(false);
        return toast.error(result?.message || "Couldn’t join that room.");
      }
      setParticipants(result.participants || []);
      setJoined(true);
      api.get(`/meetings/${encodeURIComponent(meeting.meetingCode)}/messages`)
        .then(({ data }) => setMessages(data.data.messages))
        .catch(() => toast.error("Couldn’t load the meeting chat history."));
      for (const person of result.participants || []) await sendOffer(person.socketId, meeting.meetingCode);
      socket.emit("meeting:media-status", { meetingCode: meeting.meetingCode, audio: true, video: true, sharing: false });
    } catch (error) {
      cleanupMedia();
      setMediaReady(false);
      toast.error(error.name === "NotAllowedError" ? "Allow camera and microphone access to join." : "Camera or microphone is unavailable.");
    }
  }

  async function leaveMeeting() {
    if (socket?.connected) {
      await Promise.race([
        new Promise(resolve => socket.emit("meeting:leave", { meetingCode: meeting?.meetingCode }, resolve)),
        new Promise(resolve => setTimeout(resolve, 500))
      ]);
    }
    await api.post(`/meetings/${encodeURIComponent(code)}/leave`).catch(() => {});
    cleanupMedia();
    navigate("/app/meetings");
  }

  async function endMeeting() {
    try {
      await api.patch(`/meetings/${encodeURIComponent(code)}/end`);
      cleanupMedia();
      navigate("/app/meetings");
    } catch (error) { toast.error(error.response?.data?.message || "Couldn’t end the meeting."); }
  }

  function toggleMic() {
    const next = !micOn;
    localStream.current?.getAudioTracks().forEach(track => { track.enabled = next; });
    setMicOn(next);
    socket.emit("meeting:media-status", { meetingCode: meeting.meetingCode, audio: next, video: cameraOn, sharing });
  }

  function toggleCamera() {
    const next = !cameraOn;
    localStream.current?.getVideoTracks().forEach(track => { track.enabled = next; });
    setCameraOn(next);
    socket.emit("meeting:media-status", { meetingCode: meeting.meetingCode, audio: micOn, video: next, sharing });
  }

  async function toggleShare() {
    if (sharing) {
      displayStream.current?.getTracks().forEach(track => track.stop());
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) return toast.error("Screen sharing isn’t supported by this browser.");
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      displayStream.current = stream;
      const screenTrack = stream.getVideoTracks()[0];
      for (const { pc } of peers.current.values()) {
        const sender = pc.getSenders().find(item => item.track?.kind === "video");
        if (sender) await sender.replaceTrack(screenTrack);
      }
      if (localVideo.current) localVideo.current.srcObject = stream;
      setSharing(true);
      screenTrack.onended = () => stopSharing();
      socket.emit("meeting:media-status", { meetingCode: meeting.meetingCode, audio: micOn, video: true, sharing: true });
    } catch (error) {
      if (error.name !== "NotAllowedError") toast.error("Couldn’t share your screen.");
    }
  }

  async function stopSharing() {
    const cameraTrack = localStream.current?.getVideoTracks()[0];
    if (!cameraTrack) return;
    for (const { pc } of peers.current.values()) {
      const sender = pc.getSenders().find(item => item.track?.kind === "video");
      if (sender) await sender.replaceTrack(cameraTrack);
    }
    displayStream.current?.getTracks().forEach(track => track.stop());
    displayStream.current = null;
    setSharedStream(null);
    if (localVideo.current) localVideo.current.srcObject = localStream.current;
    setSharing(false);
    socket.emit("meeting:media-status", { meetingCode: meeting.meetingCode, audio: micOn, video: cameraOn, sharing: false });
  }

  function sendMeetingMessage(event) {
    event.preventDefault();
    const value = chatText.trim();
    if (!value) return;
    socket.emit("meeting:message", {
      meetingCode: meeting.meetingCode,
      text: value,
      clientMessageId: crypto.randomUUID()
    }, result => {
      if (result?.success) setChatText("");
      else toast.error(result?.message || "Message didn’t send.");
    });
  }

  useEffect(() => { chatEnd.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);
  useEffect(() => () => {
    if (joined && meeting) socket?.emit("meeting:leave", { meetingCode: meeting.meetingCode });
    cleanupMedia();
  }, [joined, meeting, socket]);

  if (!meeting) return <div className="page-loading"><span className="spinner" />Opening your room</div>;
  const isHost = idOf(meeting.hostId) === currentUser._id;
  const participantCount = participants.length + (joined ? 1 : 0);

  if (!joined) return <main className="lobby-page">
    <header className="lobby-header"><button className="icon-button" onClick={() => navigate("/app/meetings")} aria-label="Back"><ArrowLeft size={19} /></button><span className="brand"><span className="brand-mark">n</span><span>NEXORA</span></span><span className="lobby-private">Room <b>{meeting.meetingCode}</b></span></header>
    <div className="lobby-content"><div className="lobby-preview">{mediaReady ? <video ref={localVideo} autoPlay muted playsInline /> : <div className="lobby-avatar">{currentUser.avatar ? <img src={currentUser.avatar} alt="" /> : initials(currentUser.fullName)}</div>}<div className="lobby-preview-label"><span>{currentUser.fullName}</span><span>{mediaReady ? "Preview" : "Camera stays off until you join"}</span></div>{mediaReady && <div className="lobby-controls"><button className={`call-control ${micOn ? "" : "off"}`} onClick={() => { const next = !micOn; localStream.current?.getAudioTracks().forEach(track => { track.enabled = next; }); setMicOn(next); }} aria-label="Toggle microphone">{micOn ? <Mic size={18} /> : <MicOff size={18} />}</button><button className={`call-control ${cameraOn ? "" : "off"}`} onClick={() => { const next = !cameraOn; localStream.current?.getVideoTracks().forEach(track => { track.enabled = next; }); setCameraOn(next); }} aria-label="Toggle camera">{cameraOn ? <Video size={18} /> : <VideoOff size={18} />}</button></div>}</div>
      <div className="lobby-details"><span className="eyebrow">YOU’RE INVITED</span><h1>{meeting.title || "Quick meeting"}</h1><p>Check your camera and microphone, then join the conversation.</p><div className="lobby-permissions"><span><Mic size={16} /> Microphone</span><span><Video size={16} /> Camera</span></div><button className="button button-primary button-large" onClick={joinMeeting} disabled={!socket?.connected}>{mediaReady ? "Join meeting" : "Check camera & join"} <ArrowRight size={17} /></button>{!socket?.connected && <small className="connection-note">Connecting securely to the room…</small>}</div>
    </div>
  </main>;

  return <main className="meeting-room">
    <header className="room-header"><div className="room-brand"><span className="brand-mark">n</span><span>NEXORA <small>MEET</small></span><i /></div><div className="room-meta"><span>{elapsed}</span><span className="room-code">{meeting.meetingCode}</span><button className="icon-button room-copy" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/meet/${meeting.meetingCode}`).then(() => toast.success("Invite link copied."))} aria-label="Copy invite link"><Copy size={16} /></button></div><button className="icon-button room-more" aria-label="More options"><MoreHorizontal size={20} /></button></header>
    <div className={`room-body ${chatOpen || peopleOpen ? "with-panel" : ""}`}>
      <section className={`video-stage ${participantCount === 1 ? "solo" : ""}`}>
        <div className="video-grid">
          <div className="video-cell"><MediaTile stream={sharing ? sharedStream : localStream.current} name={currentUser.fullName} avatar={currentUser.avatar} local muted micOn={micOn} videoOn={cameraOn || sharing} sharing={sharing} /></div>
          {participants.map(person => {
            const status = mediaStatus[person.userId] || {};
            return <div className="video-cell" key={person.socketId}><MediaTile stream={remoteStreams[person.socketId]} name={person.fullName} micOn={status.audio !== false} videoOn={status.video !== false || status.sharing} sharing={status.sharing} /></div>;
          })}
          {participants.length === 0 && <div className="waiting-card"><span className="waiting-icon"><Users size={20} /></span><strong>Room is ready for your people</strong><span>Copy the room link and invite someone in.</span><button className="button button-outline" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/meet/${meeting.meetingCode}`).then(() => toast.success("Invite link copied."))}><Copy size={15} /> Copy invite link</button></div>}
        </div>
        <div className="meeting-toolbar"><div className="toolbar-side"><span className="participant-indicator"><Users size={15} /> {participantCount}</span><span className="toolbar-code">{meeting.meetingCode}</span></div><div className="call-actions">
          <button className={`call-control ${micOn ? "" : "off"}`} onClick={toggleMic} title={micOn ? "Mute microphone" : "Unmute microphone"}>{micOn ? <Mic size={19} /> : <MicOff size={19} />}</button>
          <button className={`call-control ${cameraOn ? "" : "off"}`} onClick={toggleCamera} title={cameraOn ? "Turn camera off" : "Turn camera on"}>{cameraOn ? <Video size={19} /> : <VideoOff size={19} />}</button>
          <button className={`call-control ${sharing ? "sharing" : ""}`} onClick={toggleShare} title={sharing ? "Stop sharing" : "Share screen"}><MonitorUp size={19} /></button>
          <button className={`call-control ${peopleOpen ? "panel-selected" : ""}`} onClick={() => { setPeopleOpen(!peopleOpen); setChatOpen(false); }} title="Participants"><Users size={19} /></button>
          <button className={`call-control ${chatOpen ? "panel-selected" : ""}`} onClick={() => { const next = !chatOpen; setChatOpen(next); if (next) setUnreadChat(0); setPeopleOpen(false); }} title="Meeting chat"><MessageCircle size={19} />{unreadChat > 0 && <i className="chat-unread">{unreadChat > 99 ? "99+" : unreadChat}</i>}</button>
          <button className="call-control leave-control" onClick={leaveMeeting} title="Leave meeting"><PhoneOff size={19} /></button>
          {isHost && <button className="end-meeting-button" onClick={endMeeting}>End for all</button>}
        </div><div className="toolbar-side toolbar-right"><span>{currentUser.fullName}</span><span className="avatar avatar-tiny">{currentUser.avatar ? <img src={currentUser.avatar} alt="" /> : initials(currentUser.fullName)}</span></div></div>
      </section>
      {chatOpen && <aside className="meeting-panel"><div className="meeting-panel-head"><div><strong>In-call messages</strong><small>Messages are saved for participants</small></div><button className="icon-button" onClick={() => setChatOpen(false)} aria-label="Close chat"><X size={18} /></button></div><div className="meeting-chat-list">{messages.map(message => <article className="meeting-message" key={message._id}><strong>{message.senderId?.fullName || currentUser.fullName}</strong><span>{message.text}</span><small>{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small></article>)}<div ref={chatEnd} />{!messages.length && <div className="empty-note">Say hello to everyone in the room.</div>}</div><form className="meeting-chat-composer" onSubmit={sendMeetingMessage}><input value={chatText} onChange={event => setChatText(event.target.value)} placeholder="Send a message" maxLength={1000} /><button className="send-button" disabled={!chatText.trim()} aria-label="Send"><Send size={16} /></button></form></aside>}
      {peopleOpen && <aside className="meeting-panel"><div className="meeting-panel-head"><div><strong>People in this room</strong><small>{participantCount} participant{participantCount === 1 ? "" : "s"}</small></div><button className="icon-button" onClick={() => setPeopleOpen(false)} aria-label="Close participants"><X size={18} /></button></div><div className="meeting-people-list"><div className="meeting-person"><span className="avatar">{currentUser.avatar ? <img src={currentUser.avatar} alt="" /> : initials(currentUser.fullName)}</span><span>{currentUser.fullName} <small>You{isHost ? " · Host" : ""}</small></span><i className={micOn ? "mic-indicator" : "mic-indicator muted"}>{micOn ? <Mic size={13} /> : <MicOff size={13} />}</i></div>{participants.map(person => <div className="meeting-person" key={person.socketId}><span className="avatar">{initials(person.fullName)}</span><span>{person.fullName} <small>{person.userId === idOf(meeting.hostId) ? "Host" : "In this room"}</small></span><i className={mediaStatus[person.userId]?.audio === false ? "mic-indicator muted" : "mic-indicator"}>{mediaStatus[person.userId]?.audio === false ? <MicOff size={13} /> : <Mic size={13} />}</i></div>)}</div></aside>}
    </div>
  </main>;
}
