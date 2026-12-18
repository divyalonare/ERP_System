import { useState } from "react";
import { Moon, Sun } from "lucide-react";

export default function ThemeToggle() {
    const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
    const label = dark ? "Switch to light mode" : "Switch to dark mode";

    function toggle() {
        const theme = dark ? "light" : "dark";
        document.documentElement.dataset.theme = theme;
        setDark(!dark);
        try {
            localStorage.setItem("mini-erp-theme", theme);
        } catch {
            // The theme still works when browser storage is disabled.
        }
    }

    return <button type="button" className="theme-toggle" aria-label={label} title={label} onClick={toggle}>
        {dark ? <Sun size={20}/> : <Moon size={20}/>}
    </button>;
}
