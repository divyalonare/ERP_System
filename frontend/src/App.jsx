import { lazy, Suspense } from "react";
import { useState, useEffect } from "react";
import { BrowserRouter, Navigate, Routes, Route } from "react-router-dom";
import { Boxes, LogOut } from "lucide-react";
import Login from "./features/Login";
import Warehouse from "./components/Warehouse";
import { ParcelRoute } from "./components/Delivery";
import ThemeToggle from "./components/ThemeToggle";
import { authRequest } from "./api/auth";
import "bootstrap/dist/css/bootstrap-grid.min.css";
import "@fontsource-variable/manrope/index.css";
import "./style.css";

const Workspace = lazy(() => import("./features/Workspace"));
const key = "mini-erp-session";

function App() {
    const [user, setUser] = useState(null);
    const [token, setToken] = useState(() => sessionStorage.getItem(key));
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);

    const [profileVersion, setProfileVersion] = useState(0);
    const refreshProfile = () => setProfileVersion(value => value + 1);

    function clearSession(message) {
        sessionStorage.removeItem(key);
        setToken(null);
        setUser(null);
        setError("");
        setNotice(message);
    }

    useEffect(() => {
        if (!token) return;
        let active = true;
        function expire() {
            clearSession("Your session ended. Please sign in again.");
        }
        let timer;
        try {
            const payload = token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
            const { exp } = JSON.parse(atob(payload));
            if (!Number.isFinite(exp) || exp * 1000 <= Date.now()) return expire();
            timer = setTimeout(expire, exp * 1000 - Date.now());
        } catch {
            return expire();
        }
        function refresh() {
            authRequest("me", token).then(data => {
                if (active) {
                    setUser(data.user);
                    setError("");
                }
            }).catch(err => {
                if (!active) return;
                if (err.status === 401) expire();
                else setError(err.message);
            });
        }
        refresh();
        window.addEventListener("focus", refresh);
        return () => {
            active = false;
            clearTimeout(timer);
            window.removeEventListener("focus", refresh);
        };
    }, [token, profileVersion]);

    function signIn(data) {
        sessionStorage.setItem(key, data.token);
        setToken(data.token);
        setUser(data.user);
    }

    async function signOut() {
        setBusy(true);
        try {
            await authRequest("logout", token);
            clearSession("You’ve signed out.");
        } catch (err) {
            if (err.status === 401) clearSession("Your session ended.");
            else setError(err.message);
        } finally {
            setBusy(false);
        }
    }

    const account = user ? <section>
        <h1>My account</h1>
        <p className="intro">{user.full_name} · {user.email}</p>
        <strong>Assigned roles</strong>
        <p>{user.roles.join(", ") || "No assigned roles"}</p>
        <details>
            <summary>Permissions ({user.permissions.length})</summary>
            <ul>{user.permissions.map(code => <li key={code}>{code.replaceAll(".", " · ")}</li>)}</ul>
        </details>
        {error && <p role="alert" className="problem">{error}</p>}
        <button className="primary w-100" onClick={signOut} disabled={busy}>
            <LogOut size={18}/>{busy ? "Signing out…" : "Sign out"}
        </button>
    </section> : <section role="status">{error || "Checking your session…"}
        {error && <button className="primary w-100" onClick={() => location.reload()}>Retry</button>}
    </section>;

    if (token) return <BrowserRouter>
        <Suspense fallback={<p role="status">Loading workspace…</p>}>
            {user ? <Workspace {...{token,user,account,signOut,busy,error,clearSession,refreshProfile}}/> : account}
        </Suspense>
    </BrowserRouter>;

    return <BrowserRouter>
        <main className="layout">
            <ThemeToggle/>
            <aside>
                <div className="brand d-flex align-items-center"><Boxes size={36}/>Mini ERP</div>
                <Warehouse />
                <p className="caption"><ParcelRoute/>Inventory, purchases and orders</p>
            </aside>
            <div className="panel d-flex align-items-center justify-content-center">
                <Routes>
                    <Route path="/login" element={<Login onLogin={signIn} notice={notice}/>}/>
                    <Route path="*" element={<Navigate to="/login" replace/>}/>
                </Routes>
            </div>
        </main>
    </BrowserRouter>;
}

export default App;
