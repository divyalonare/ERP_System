import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Records } from "./Overview";
import "./contacts.css";

const money = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});

function Profile({profile,supplier}) {
    const [payments,setPayments] = useState(false);
    const fields = {
        ...(supplier && {"Contact person":profile.contact_person,"GST number":profile.gst_number}),
        Email: profile.email, Phone:profile.phone, Address:profile.address
    };
    return <>
        <div className="balance">
            <span>{supplier?"Outstanding payable":"Outstanding receivable"}</span>
            <strong>{money.format(profile.outstanding)}</strong>
        </div>
        <dl>{Object.entries(fields).map(([label,value])=>
            <div key={label}><dt>{label}</dt><dd>{value||"—"}</dd></div>)}</dl>
        <div className="user-tabs">
            <button aria-pressed={!payments} onClick={()=>setPayments(false)}>
                {supplier?"Purchase orders":"Sales orders"} ({profile.orders.length})
            </button>
            <button aria-pressed={payments} onClick={()=>setPayments(true)}>Payments ({profile.payments.length})</button>
        </div>
        {payments ? <Records key="payments" rows={profile.payments} searchable
            columns={["date","reference","order_no","method","amount"]}/> :
            <Records key="orders" rows={profile.orders} searchable
                columns={["order_no","outstanding","date","status","total","paid","credit","refunded"]}/>}
    </>;
}

function ContactDialog({mode,item,supplier,request,close,complete}) {
    const ref=useRef(null);
    const [busy,setBusy]=useState(false);
    const [problem,setProblem]=useState("");
    const [profile,setProfile]=useState(null);
    const view=mode==="View";
    const status=mode==="Activate" || mode==="Deactivate";
    const kind=supplier?"supplier":"customer";
    const title=view?item.name:mode+" "+kind;
    useEffect(()=>{
        ref.current.showModal();
        if (!view) return;
        let live=true;
        request("/"+item.id).then(data=>{if(live)setProfile(data);})
            .catch(err=>{if(live)setProblem(err.message);});
        return ()=>{live=false;};
    },[item.id,view]);

    async function submit(event) {
        event.preventDefault();
        if (busy) return;
        setProblem("");
        setBusy(true);
        const path=status?"/"+item.id+"/status":item.id?"/"+item.id:"";
        const body=status?{is_active:mode==="Activate"}:Object.fromEntries(new FormData(event.currentTarget));
        try {
            const saved=await request(path,status?"PATCH":item.id?"PUT":"POST",body);
            complete(saved.name+" "+({Add:"created",Edit:"updated",Activate:"activated",Deactivate:"deactivated"})[mode]+".");
        } catch(err) {
            setProblem(err.message);
            setBusy(false);
        }
    }
    function field(key,label,options={}) {
        return <label>{label}<input className="filter" name={key} defaultValue={item[key]||""} {...options}/></label>;
    }
    return <dialog className={view?"contact-profile":""} ref={ref} aria-labelledby="contact-title"
        onCancel={event=>busy?event.preventDefault():close()}>
        <div className="report-head">
            <h2 id="contact-title">{title}</h2>
            <button aria-label="Close" onClick={close} disabled={busy}><X size={20}/></button>
        </div>
        {view ? profile ? <Profile profile={profile} supplier={supplier}/> :
            problem ? <p role="alert">{problem}</p> : <p role="status">Loading profile…</p> :
        <form onSubmit={submit}>
            {status ? <p>{mode} <strong>{item.name}</strong>? Order and payment records will stay available.</p> :
            <>
                {field("name",supplier?"Supplier name":"Customer name",{required:true,maxLength:150})}
                {supplier && field("contact_person","Contact person",{maxLength:150})}
                {field("email","Email address",{type:"email",maxLength:255})}
                {field("phone","Phone",{type:"tel",maxLength:30})}
                {supplier && field("gst_number","GST number (optional)",{maxLength:15,minLength:15})}
                <label>Address<textarea className="filter" name="address" rows={3} maxLength={1000} defaultValue={item.address||""}/></label>
            </>}
            {problem && <p className="problem" role="alert">{problem}</p>}
            <div className="actions">
                <button type="button" disabled={busy} onClick={close}>Cancel</button>
                <button className="primary" disabled={busy}>{busy?"Saving…":mode==="Edit"?"Save changes":title}</button>
            </div>
        </form>}
    </dialog>;
}

export default function Contacts({page,data,headers,url,clearSession,refresh}) {
    const [editor,setEditor]=useState(null);
    const [notice,setNotice]=useState("");
    const [filter,setFilter]=useState("");
    const supplier=page==="suppliers";
    const kind=supplier?"supplier":"customer";
    const rows=data.filter(row=>filter==="due"?Number(row.outstanding)>0:!filter||String(row.is_active)===filter);
    function open(mode,item={}) {
        setNotice("");
        setEditor({mode,item});
    }
    async function request(path,method="GET",body) {
        const response=await fetch(url+path,{method,headers:{...headers,"Content-Type":"application/json"},
            signal:AbortSignal.timeout(15000),body:JSON.stringify(body)});
        if (response.status===401) clearSession("Your session ended. Please sign in again.");
        const result=await response.json();
        if (!response.ok) throw Error(result.message||"Unable to load this contact.");
        return result;
    }
    function complete(message) {
        setEditor(null);
        setNotice(message);
        refresh();
    }
    return <article className="admin contacts">
        <div className="actions">
            <h2>{rows.length} {rows.length===1?kind:page}</h2>
            <select aria-label="Filter contacts" value={filter} onChange={e=>setFilter(e.target.value)}>
                <option value="">All statuses</option><option value="true">Active</option>
                <option value="false">Inactive</option><option value="due">Balance due</option>
            </select>
            <button className="primary" onClick={()=>open("Add")}><Plus size={17}/>Add {kind}</button>
        </div>
        {notice && <p role="status">{notice}</p>}
        <Records searchable rows={rows} columns={["name",...(supplier?["contact_person"]:[]),"phone","email","orders","outstanding","is_active"]}
            renderName={row=><button className="contact-name" onClick={()=>open("View",row)}>{row.name}</button>}
            actions={row=><>
                <button onClick={()=>open("Edit",row)}>Edit</button>
                <button onClick={()=>open(row.is_active?"Deactivate":"Activate",row)}>{row.is_active?"Deactivate":"Activate"}</button>
            </>}/>
        {editor && <ContactDialog {...editor} {...{supplier,request,complete}} close={()=>setEditor(null)}/>}
    </article>;
}
