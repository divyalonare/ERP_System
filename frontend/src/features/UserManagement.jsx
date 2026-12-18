import { useEffect, useRef, useState } from "react";
import { Plus, X, Pencil, Power } from "lucide-react";
import { Records } from "./Overview";
import "./users.css";

const core = ["users.manage","roles.manage","permissions.manage"];
const label = code => code.split(".").reverse().join(" ").replace(/^./,letter=>letter.toUpperCase());

function Editor({mode, item, roles, own, save, close}) {
    const dialog = useRef(null);
    const [busy,setBusy] = useState(false);
    const [error,setError] = useState("");
    const status = mode==="status";
    const title = status ? (item.is_active ? "Deactivate user" : "Activate user") : item.id ? "Edit user" : "Add user";
    useEffect(()=>{dialog.current.showModal();},[]);
    async function submit(event) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const body = status ? {is_active:!item.is_active} : {
            full_name:form.get("full_name"), email:form.get("email"),
            roles:own ? item.roles : form.getAll("roles"),
            password:form.get("password") || undefined
        };
        if (!status && !body.roles.length) return setError("Select at least one role.");
        setBusy(true);
        try {
            await save(status ? "/"+item.id+"/status" : item.id ? "/"+item.id : "",
                status ? "PATCH" : item.id ? "PUT" : "POST",body,
                status ? (item.is_active?"User deactivated.":"User activated.") : item.id?"User updated.":"User created.");
            close();
        } catch(err) {
            setError(err.message);
            setBusy(false);
        }
    }
    return <dialog ref={dialog} aria-labelledby="editor-title" onCancel={e=>busy?e.preventDefault():close()}>
        <form onSubmit={submit}>
            <div className="report-head"><h2 id="editor-title">{title}</h2>
                <button type="button" disabled={busy} onClick={close} aria-label="Close"><X size={19}/></button>
            </div>
            {status ? <p>{item.is_active ? "This will sign out " + item.full_name + " on every device and block future sign-ins."
                : item.full_name + " will be able to sign in again."}</p> : <>
                <label>Full name<input className="filter" name="full_name" maxLength={100} defaultValue={item.full_name} required/></label>
                <label>Email address<input className="filter" name="email" type="email" maxLength={255} defaultValue={item.email} autoComplete="off" required/></label>
                {!item.id && <label>Initial password<input className="filter" name="password" type="password" autoComplete="new-password" minLength={12} required/>
                    <small>At least 12 characters, up to 72 bytes</small></label>}
                <fieldset disabled={own}><legend>Assigned roles</legend>
                    {roles.map(role=><label key={role.id}><input type="checkbox" name="roles" value={role.id}
                        defaultChecked={item.roles?.includes(role.id)}/>{role.name}</label>)}
                </fieldset>
                {own && <small>Another administrator can change your roles.</small>}
            </>}
            {error && <p role="alert" className="problem">{error}</p>}
            <div className="actions"><button type="button" onClick={close} disabled={busy}>Cancel</button>
                <button className="primary" disabled={busy}>{busy?"Saving…":mode==="edit"?"Save changes":title}</button>
            </div>
        </form>
    </dialog>;
}

function Permissions({role,permissions,save}) {
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState("");
    async function submit(event) {
        event.preventDefault();
        const codes = new FormData(event.currentTarget).getAll("code");
        if (role.name==="Admin") codes.push(...core);
        setBusy(true);
        try {
            await save("/roles/"+role.id+"/permissions","PUT",{permissions:codes},"Permissions saved for "+role.name+".");
            setError("");
        } catch(err) {setError(err.message);}
        finally {setBusy(false);}
    }
    return <form onSubmit={submit}>
        <p>Changes apply to everyone assigned this role. Core administration stays with Admin.</p>
        <fieldset disabled={busy}>
            {permissions.map(code=><label key={code}><input type="checkbox" name="code" value={code}
                disabled={core.includes(code)} defaultChecked={role.permissions.includes(code)}/>{label(code)}</label>)}
        </fieldset>
        {error && <p className="problem" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy?"Saving…":"Save permissions"}</button>
    </form>;
}

export default function UserManagement({data,user,headers,refresh,clearSession,refreshProfile,url}) {
    const {users,roles,permissions,activity}=data;
    const [tab,setTab]=useState("Users");
    const [role,setRole]=useState(roles[0].id);
    const [editor,setEditor]=useState(null);
    const [notice,setNotice]=useState("");
    const [query,setQuery]=useState("");
    const [status,setStatus]=useState("");
    const [page,setPage]=useState(0);
    const [ascending,setAscending]=useState(true);
    const roleNames = row=>roles.filter(r=>row.roles.includes(r.id)).map(r=>r.name).join(", ");
    const rows=users.filter(row=>(!status || String(row.is_active)===status) &&
        [row.full_name,row.email,roleNames(row)].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
        .sort((a,b)=>a.full_name.localeCompare(b.full_name)*(ascending?1:-1));
    const current=Math.min(page,Math.max(0,Math.ceil(rows.length/10)-1));

    async function save(path,method,body,message) {
        setNotice("");
        const response=await fetch(url+path,{method,headers:{...headers,"Content-Type":"application/json"},
            body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
        if(response.status===401) {
            clearSession("Your session ended. Please sign in again.");
            return;
        }
        if(!response.ok) throw Error((await response.json()).message || "Unable to save changes.");
        setNotice(message);
        refresh();
        refreshProfile();
    }

    return <div className="admin">
        <div className="user-tabs">{["Users","Role permissions","Activity log"].map(name=>
            <button key={name} aria-pressed={name===tab} onClick={()=>{setNotice("");setTab(name);}}>{name}</button>)}</div>
        {notice && <p role="status">{notice}</p>}
        <article>
            {tab==="Users" && <>
                <div className="actions">
                    <input className="filter" type="search" placeholder="Search name, email or role" aria-label="Search users"
                        value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
                    <select value={status} aria-label="Account status" onChange={e=>{setStatus(e.target.value);setPage(0);}}>
                        <option value="">All statuses</option><option value="true">Active</option><option value="false">Inactive</option>
                    </select>
                    <button className="primary" onClick={()=>setEditor({mode:"create",item:{}})}><Plus size={17}/>Add user</button>
                </div>
                <div className="scroll"><table>
                    <thead><tr><th><button onClick={()=>setAscending(!ascending)}>Name {ascending?"↑":"↓"}</button></th>
                        <th>Roles</th><th>Status</th><th>Actions</th></tr></thead>
                    <tbody>{rows.slice(current*10,current*10+10).map(row=><tr key={row.id}>
                        <td><strong>{row.full_name}</strong>{row.id===user.id && " (you)"}<small>{row.email}</small></td>
                        <td>{roleNames(row)||"—"}</td>
                        <td><i style={{background:row.is_active?"var(--teal)":"var(--coral)"}}/>{row.is_active?"Active":"Inactive"}</td>
                        <td>{row.demo?"Demo account":<>
                            <button onClick={()=>setEditor({mode:"edit",item:row})}><Pencil size={14}/> Edit</button>
                            {row.id!==user.id && <button onClick={()=>setEditor({mode:"status",item:row})}>
                                <Power size={14}/> {row.is_active?"Deactivate":"Activate"}</button>}
                        </>}</td>
                    </tr>)}</tbody>
                </table></div>
                {!rows.length && <p>No users match these filters.</p>}
                {rows.length>10 && <div className="paging">
                    <button disabled={!current} onClick={()=>setPage(current-1)}>Previous</button>
                    {current+1} / {Math.ceil(rows.length/10)}
                    <button disabled={(current+1)*10>=rows.length} onClick={()=>setPage(current+1)}>Next</button>
                </div>}
                {editor && <Editor {...editor} own={editor.item.id===user.id} roles={roles} save={save} close={()=>setEditor(null)}/>}
            </>}
            {tab==="Role permissions" && <>
                <label>Role <select value={role} onChange={e=>{setRole(e.target.value);setNotice("");}}>
                    {roles.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
                <Permissions key={role} role={roles.find(r=>r.id===role)} permissions={permissions} save={save}/>
            </>}
            {tab==="Activity log" && <>
                <p>Latest 200 events</p>
                <Records searchable rows={activity.map(event=>({
                    time:new Date(event.created_at).toLocaleString("en-IN"),actor:event.actor,
                    action:event.action.replaceAll("."," · ").replaceAll("_"," "),target:event.target
                }))}/>
            </>}
        </article>
    </div>;
}
