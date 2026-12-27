import { ArrowRight, AudioLines, MessageCircle, MonitorPlay, ShieldCheck, Sparkles, Video } from "lucide-react";
import { Link } from "react-router-dom";

export default function LandingPage() {
  return (
    <main className="landing">
      <header className="landing-nav">
        <Link className="brand" to="/"><span className="brand-mark">n</span><span>NEXORA</span></Link>
        <nav><a href="#features">Features</a><a href="#meet">Video meetings</a></nav>
        <div className="nav-actions"><Link className="button button-quiet" to="/login">Sign in</Link><Link className="button button-primary" to="/register">Get started <ArrowRight size={16} /></Link></div>
      </header>
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><Sparkles size={14} /> A little closer, wherever you are</div>
          <h1>Great conversations.<br /><span>Meaningful connections.</span></h1>
          <p>Thoughtful chats and face-to-face meetings come together in one calm, simple space. Pick up where the conversation takes you.</p>
          <div className="hero-actions"><Link className="button button-primary button-large" to="/register">Create your free account <ArrowRight size={17} /></Link><Link className="text-link" to="/login">I already have an account</Link></div>
          <div className="hero-note"><span className="online-dot" /> Real people. Real-time conversations.</div>
        </div>
        <div className="hero-art" aria-label="Nexora chat preview">
          <div className="orbit orbit-one" /><div className="orbit orbit-two" />
          <div className="preview-card" aria-label="Illustrative chat interface">
            <div className="preview-top"><span className="window-dot" /><span className="window-dot" /><span className="window-dot" /><span className="preview-label">CHAT PREVIEW</span></div>
            <div className="preview-head"><span className="preview-skeleton-avatar" /><span className="preview-skeleton-lines"><i /><i /></span><Video className="preview-video" size={18} /></div>
            <div className="preview-date">A SPACE FOR YOUR CONVERSATIONS</div>
            <div className="bubble bubble-them" aria-hidden="true"><i /><i /></div>
            <div className="bubble bubble-you" aria-hidden="true"><i /><i /></div>
            <div className="preview-compose"><span>Write a message…</span><span className="send-orb"><ArrowRight size={14} /></span></div>
          </div>
          <div className="float-note"><span className="float-icon"><AudioLines size={17} /></span><span><b>Clear, easy calls</b><small>Face-to-face, in a tap</small></span></div>
        </div>
      </section>
      <section className="feature-band" id="features">
        <div className="section-heading"><span className="eyebrow">MADE FOR THE MOMENTS THAT MATTER</span><h2>Everything in its right place.</h2><p>No juggling apps. Just an easier way to stay in touch.</p></div>
        <div className="feature-grid">
          <article className="feature-card"><span className="feature-icon purple"><MessageCircle size={21} /></span><h3>Conversations that flow</h3><p>Send a quick note, share a photo, and find your people without losing the thread.</p></article>
          <article className="feature-card" id="meet"><span className="feature-icon blue"><MonitorPlay size={21} /></span><h3>Meet, face to face</h3><p>Make a room, share the link, and connect with live video and audio right in your browser.</p></article>
          <article className="feature-card"><span className="feature-icon gold"><ShieldCheck size={21} /></span><h3>Private by design</h3><p>Your conversations are available to their participants. Your password is securely hashed.</p></article>
        </div>
      </section>
      <section className="closing-cta"><div><span className="eyebrow">YOUR NEXT HELLO IS RIGHT HERE</span><h2>Make room for good conversations.</h2></div><Link className="button button-primary button-large" to="/register">Join Nexora <ArrowRight size={17} /></Link></section>
      <footer className="landing-footer"><Link className="brand" to="/"><span className="brand-mark">n</span><span>NEXORA</span></Link><span>Connect beyond boundaries.</span><span>© {new Date().getFullYear()} Nexora</span></footer>
    </main>
  );
}
