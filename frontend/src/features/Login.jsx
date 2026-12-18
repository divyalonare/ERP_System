import { useState } from "react";
import { Eye, EyeOff, Mail, LockKeyhole, CircleAlert } from "lucide-react";
import { authRequest } from "../api/auth";

export default function Login({ onLogin, notice }) {
    const [visible, setVisible] = useState(false);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    async function submit(event) {
        event.preventDefault();
        if (busy) return;
        const credentials = Object.fromEntries(new FormData(event.currentTarget));
        setBusy(true);
        setError("");
        try {
            onLogin(await authRequest("login", null, credentials));
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    }

    return <form onSubmit={submit}>
        <h1>Welcome back</h1>
        <p className="intro">{notice || "Sign in to your Mini ERP workspace."}</p>
        <label htmlFor="email">Email address</label>
        <div className="field">
            <Mail aria-hidden="true" />
            <input id="email" name="email" type="email" placeholder="you@company.com"
                autoComplete="username" maxLength={255} required />
        </div>
        <label htmlFor="password">Password</label>
        <div className="field">
            <LockKeyhole aria-hidden="true" />
            <input id="password" name="password" type={visible ? "text" : "password"}
                placeholder="Enter your password" autoComplete="current-password" required />
            <button className="reveal" type="button" aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => setVisible(!visible)}>{visible ? <EyeOff /> : <Eye />}</button>
        </div>
        {error && <p className="problem" role="alert"><CircleAlert size={19}/>{error}</p>}
        <button className="primary w-100" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="hint">Need access? Contact your administrator.</p>
    </form>;
}
