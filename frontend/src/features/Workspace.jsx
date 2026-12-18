import { lazy, useState, useEffect } from "react";
import { NavLink, Navigate, useLocation } from "react-router-dom";
import { Boxes, LayoutDashboard, Package, Users, Truck, ShoppingBag, ClipboardList, Layers, Warehouse,
    Undo2, Wallet, Bell, RefreshCw, Menu, CircleUserRound, LogOut, UsersRound, Tags, Ruler } from "lucide-react";
import Inventory from "./Inventory";
import Contacts from "./Contacts";
import Catalog from "./Catalog";
import ThemeToggle from "../components/ThemeToggle";
import { DeliveryTrack, LoadingDock } from "../components/Delivery";
import UserManagement from "./UserManagement";
import Overview, { Records } from "./Overview";
import "./workspace.css";

const pages = {
    dashboard: ["Dashboard", LayoutDashboard],
    products: ["Products", Package, "products.read"],
    categories: ["Categories", Tags, "categories.manage"],
    units: ["Units", Ruler, "units.manage"],
    customers: ["Customers", Users, "customers.manage"],
    suppliers: ["Suppliers", Truck, "suppliers.manage"],
    purchases: ["Purchases", ClipboardList, "purchases.read"],
    sales: ["Sales", ShoppingBag, "sales.read"],
    inventory: ["Inventory", Layers, "inventory.read"],
    warehouses: ["Warehouses", Warehouse, "inventory.read"],
    returns: ["Returns", Undo2, "sales.returns"],
    payments: ["Payments", Wallet, "payments.read"],
    users: ["User management", UsersRound, "users.manage"],
    notifications: ["Notifications", Bell],
    account: ["My account", CircleUserRound]
};
const base = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

const Purchasing = lazy(() => import("./Purchasing"));
const Returns = lazy(() => import("./Returns"));
const Payments = lazy(() => import("./Payments"));

export default function Workspace({ token, user, account, signOut, busy, error, clearSession, refreshProfile }) {
    const page = useLocation().pathname.slice(1);
    const [collapsed, setCollapsed] = useState(false);
    const [open, setOpen] = useState(false);
    const [version, setVersion] = useState(0);
    const [result,setResult] = useState({});
    const [unread,setUnread] = useState(0);
    const catalog = ["products","categories","units"].includes(page);
    const visible = Object.keys(pages).filter(key=> !pages[key][2] || user.permissions.includes(pages[key][2]) || (key==="returns" && user.permissions.some(p=>["sales.read","purchases.read","purchases.returns"].includes(p))) || (key==="payments" && user.permissions.some(p=>["payments.customer","payments.supplier"].includes(p))) || (key==="warehouses" && user.permissions.includes("warehouses.manage")) || (key==="products" && user.permissions.includes("products.manage")));
    const permitted = visible.includes(page);
    const refresh = () => setVersion(v=>v+1);
    const headers = { Authorization: "Bearer " + token };

    useEffect(()=>{
        setOpen(false);
        if (!permitted) return;
        let current = true;
        async function load() {
            async function get(path) {
                const response = await fetch(base+"/"+path,{headers,signal:AbortSignal.timeout(12000)});
                if (response.status===401 && current) clearSession("Please sign in again.");
                if (!response.ok) throw Error(response.status===403 ? "You don’t have access to this page." : "Unable to load records. Try refreshing.");
                return response.json();
            }
            try {
                let data = page==="account" ? {} : await get(page);
                if(page==="payments") data={history:data,orders:await get("payments/orders")};
                if (page==="inventory") {
                    const allowTransfers=user.permissions.some(code=>["transfers.manage","transfers.approve"].includes(code));
                    const [options,movements,transfers]=await Promise.all([
                        get("inventory/options"),get("inventory/movements"),allowTransfers?get("inventory/transfers"):[]
                    ]);
                    data={...options,stock:data,movements,transfers};
                }
                if (catalog) {
                    const [categories, units] = page==="products" ? await Promise.all([get("categories"),get("units")]) : [[],[]];
                    data = {items:data,categories,units};
                }
                if (current) setResult({page,data});
            } catch(err) {
                if (current) setResult({page,problem:err.message});
            }
        }
        if(page!=="notifications") load();
        const close = event => { if (event.key==="Escape") setOpen(false); };
        window.addEventListener("keydown",close);
        return ()=>{ current=false; window.removeEventListener("keydown",close); };
    },[page, token, version, user.permissions.join(",")]);

    useEffect(()=>{
        let current=true;
        let loading=false;
        const inbox=page==="notifications";
        async function update(){
            if(loading || !current) return;
            loading=true;
            try {
                const response=await fetch(base+"/notifications"+(inbox?"":"/unread"),{
                    headers,signal:AbortSignal.timeout(12000)
                });
                if(!current) return;
                if(response.status===401) return clearSession("Please sign in again.");
                if(!response.ok) throw Error();
                const data=await response.json();
                if(!current) return;
                if(inbox) setResult({page,data});
                setUnread(inbox?data.filter(note=>!note.read_at).length:data.count);
            } catch {
                if(current && inbox) setResult({page,problem:"Unable to load notifications. Try refreshing."});
            } finally {loading=false;}
        }
        const visible=()=>{if(!document.hidden) update();};
        update();
        const timer=setInterval(visible,60000);
        document.addEventListener("visibilitychange",visible);
        return ()=>{
            current=false;
            clearInterval(timer);
            document.removeEventListener("visibilitychange",visible);
        };
    },[token,page,version,user.permissions.join(",")]);

    if (!permitted) return <Navigate to="/dashboard" replace/>;
    const data = result.page===page && result.data;
    async function markRead(id) {
        try {
            const response=await fetch(base+"/notifications/"+(id?encodeURIComponent(id)+"/":"")+"read",{headers,method:"PATCH"});
            if (!response.ok) throw Error();
            refresh();
        } catch {
            setResult({page,problem:"Couldn’t update notifications. Try refreshing."});
        }
    }

    return <main className={"workspace"+(collapsed?" narrow":"")+(open?" opened":"")}>
        {open && <button className="shade" aria-label="Close navigation" onClick={()=>setOpen(false)}/>}
        <nav aria-label="Main">
            <div className="brand"><Boxes size={32}/><span>Mini ERP</span></div>
            {visible.filter(key=>!["account","notifications"].includes(key)).map(key=>{
                const [name, Icon]=pages[key];
                return <NavLink key={key} to={"/"+key} title={name} aria-label={name} onClick={()=>setOpen(false)}>
                    <Icon size={19}/><span>{name}</span>
                </NavLink>;
            })}
            <button title="Sign out" aria-label="Sign out" onClick={signOut} disabled={busy}><LogOut size={19}/><span>Sign out</span></button>
        </nav>
        <div className="desk">
            <DeliveryTrack/>
            <header>
                <button aria-label="Toggle navigation" onClick={()=>matchMedia("(max-width: 800px)").matches ? setOpen(!open) : setCollapsed(!collapsed)}><Menu/></button>
                <strong>{pages[page][0]}</strong>
                <ThemeToggle/>
                <NavLink to="/notifications" aria-label={"Notifications, "+unread+" unread"}><Bell size={20}/>{unread>0 && <b>{unread}</b>}</NavLink>
                <NavLink to="/account" aria-label="My account"><CircleUserRound size={27}/><span>{user.full_name}<small>{user.roles.join(", ")}</small></span></NavLink>
            </header>
            <div className="content">
                {error && page!=="account" && <p role="alert">{error}</p>}
                {page==="account" ? account : <>
                    <div className="report-head heading">
                        <h1>{page==="dashboard"?"Overview":pages[page][0]}</h1>
                        <LoadingDock/>
                        <button title="Refresh data" aria-label="Refresh data" onClick={()=>{setResult({});refresh();}}><RefreshCw size={18}/></button>
                    </div>
                    {result.page===page && result.problem ? <p role="alert">{result.problem}</p> :
                     !data ? <p role="status">Loading…</p> :
                     page==="dashboard" ? <Overview {...{data,token,base,clearSession}}/> :
                     page==="returns" ? <Returns {...{data,user,headers,clearSession,refresh}} url={base+"/returns"}/> :
                     page==="payments" ? <Payments {...{data,user,headers,clearSession,refresh}} url={base+"/payments"}/> :
                     page==="inventory" ? <Inventory {...{data,user,headers,clearSession,refresh}} url={base+"/inventory"}/> :
                     (page==="sales" || page==="purchases" || page==="warehouses") ? <Purchasing key={page} {...{page,data,user,headers,clearSession,refresh}} url={base+"/"+page}/> :
                     (page==="customers" || page==="suppliers") ? <Contacts key={page} {...{page,data,headers,clearSession,refresh}} url={base+"/"+page}/> :
                     catalog ? <Catalog key={page} {...{page,data,user,headers,refresh,clearSession}} url={base+"/"+page}/> :
                     page==="users" ? <UserManagement {...{data,user,headers,refresh,clearSession,refreshProfile}} url={base+"/users"}/> :
                     page==="notifications" ? <article className="inbox">
                        <div className="report-head">
                            <h2>{unread} unread</h2>
                            {unread>0 && <button className="mark" onClick={()=>markRead()}>Mark all as read</button>}
                        </div>
                        {!data.length && <p>No notifications yet.</p>}
                        {data.map(n=><div className="notice" key={n.id}>
                            <div>
                                <small>{n.kind.replaceAll("_"," ")} ? {new Date(n.created_at).toLocaleDateString("en-IN")}</small>
                                <p>{n.read_at?n.message:<strong>{n.message}</strong>}</p>
                            </div>
                            {!n.read_at && <button className="mark" onClick={()=>markRead(n.id)}>Mark as read</button>}
                        </div>)}
                     </article> : <article><Records key={page} rows={data} searchable/></article>}
                </>}
            </div>
        </div>
    </main>;
}
