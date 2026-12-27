import { useState } from "react";
import { ArrowLeft, Eye, EyeOff, MessageCircle, ShieldCheck, Video } from "lucide-react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useDispatch } from "react-redux";
import toast from "react-hot-toast";
import { setUser } from "../features/authSlice.js";
import api from "../services/api.js";

export default function AuthPage({ register = false }) {
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({ fullName: "", email: "", password: "", confirmPassword: "" });
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const strength = [
    form.password.length >= 8,
    form.password.length >= 12,
    /[A-Z]/.test(form.password) && /[a-z]/.test(form.password),
    /\d/.test(form.password),
    /[^A-Za-z0-9]/.test(form.password)
  ].filter(Boolean).length;

  const update = event => setForm(current => ({ ...current, [event.target.name]: event.target.value }));
  async function submit(event) {
    event.preventDefault();
    if (register && form.password !== form.confirmPassword) return toast.error("Your passwords don’t match.");
    if (form.password.length < 8) return toast.error("Use a password with at least 8 characters.");
    setLoading(true);
    try {
      const { data } = await api.post(`/auth/${register ? "register" : "login"}`, {
        fullName: form.fullName,
        email: form.email,
        password: form.password
      });
      dispatch(setUser(data.data.user));
      toast.success(data.message || "You’re all set.");
      navigate(location.state?.from || "/app", { replace: true });
    } catch (error) {
      const message = error.response?.data?.message ||
        (error.request
          ? "Can’t reach the Nexora API. Start the backend and check that MongoDB is running."
          : "We couldn’t complete that request. Please try again.");
      toast.error(message, { duration: 6500 });
    } finally { setLoading(false); }
  }

  return (
    <main className="auth-page">
      <Link to="/" className="back-home"><ArrowLeft size={17} /> Back to home</Link>
      <section className="auth-story">
        <Link className="brand" to="/"><span className="brand-mark">n</span><span>NEXORA</span></Link>
        <div className="story-copy"><span className="eyebrow">CONNECT BEYOND BOUNDARIES</span><h1>Your people,<br /><span>closer than ever.</span></h1><p>A little note or a face-to-face hello. Your conversations have a place here.</p></div>
        <div className="story-points"><span><MessageCircle size={17} /> Messages that feel effortless</span><span><Video size={17} /> Live meetings in your browser</span><span><ShieldCheck size={17} /> Your own private account</span></div>
        <div className="story-orb" />
      </section>
      <section className="auth-panel">
        <div className="auth-card">
          <div className="auth-mobile-brand"><Link className="brand" to="/"><span className="brand-mark">n</span><span>NEXORA</span></Link></div>
          <span className="eyebrow">{register ? "A BETTER WAY TO STAY IN TOUCH" : "WELCOME BACK"}</span>
          <h2>{register ? "Create your account" : "Good to see you again."}</h2>
          <p className="auth-intro">{register ? "It only takes a moment to make your space." : "Sign in and pick up right where you left off."}</p>
          <form onSubmit={submit}>
            {register && <label>Full name<input name="fullName" autoComplete="name" placeholder="How should we call you?" value={form.fullName} onChange={update} required minLength={2} maxLength={80} /></label>}
            <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" value={form.email} onChange={update} required /></label>
            <label>Password<div className="password-field"><input name="password" type={showPassword ? "text" : "password"} autoComplete={register ? "new-password" : "current-password"} placeholder="At least 8 characters" value={form.password} onChange={update} required minLength={8} maxLength={72} /><button type="button" className="icon-button password-toggle" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
            {register && <div className={`password-strength level-${strength}`}><div>{[1, 2, 3, 4, 5].map(level => <i key={level} />)}</div><small>{form.password ? ["Very weak", "Weak", "Fair", "Good", "Strong", "Strong"][strength] : "Use 8+ characters for a stronger password"}</small></div>}
            {register && <label>Confirm password<input name="confirmPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" placeholder="Type your password again" value={form.confirmPassword} onChange={update} required /></label>}
            <button className="button button-primary auth-submit" disabled={loading}>{loading ? <><span className="spinner small" /> One moment…</> : <>{register ? "Create account" : "Sign in"} <span>→</span></>}</button>
          </form>
          <p className="auth-switch">{register ? "Already have a Nexora account?" : "New to Nexora?"} <Link to={register ? "/login" : "/register"}>{register ? "Sign in" : "Create an account"}</Link></p>
          <div className="auth-footnote"><ShieldCheck size={15} /> Your password is protected and never shown to others.</div>
        </div>
      </section>
    </main>
  );
}
