import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Records } from "./Overview";
import "./inventory.css";

const describe = value => value.replaceAll("_"," ").replace(/^./,c=>c.toUpperCase());
const time = value => new Date(value).toLocaleString("en-IN");
const line = () => ({ key:crypto.randomUUID(),product_id:"",qty:"" });

function StockForm({data,transfer,warehouse,submit,busy}) {
    const warehouses=data.warehouses.filter(w=>w.is_active);
    const [source,setSource]=useState(warehouses.some(w=>w.id===warehouse)?warehouse:"");
    const [kind,setKind]=useState("increase");
    const [lines,setLines]=useState(()=>[line()]);
    const [reference]=useState(()=> (transfer?"TR-":"ADJ-")+crypto.randomUUID());
    const available=new Map(data.stock.filter(row=>row.warehouse_id===source).map(row=>[row.product_id,Number(row.available)]));
    const products=data.products.filter(p=>!transfer||available.get(p.id)>0);
    function update(key,values) {
        setLines(rows=>rows.map(row=>row.key===key?{...row,...values}:row));
    }
    function save(event) {
        event.preventDefault();
        const fields=new FormData(event.currentTarget);
        const items=lines.map(({product_id,qty})=>({product_id,qty}));
        if (transfer) {
            submit("transfers","POST",{source_id:source,destination_id:fields.get("destination"),
                transfer_no:fields.get("reference"),items},"Transfer submitted for approval.");
        } else {
            submit("adjustments","POST",{warehouse_id:source,kind,reference:fields.get("reference"),
                reason:fields.get("reason"),...items[0]},"Stock adjustment recorded.");
        }
    }
    if (warehouses.length<(transfer?2:1)) return <p>{transfer?"Add a second active warehouse to move stock.":"Add an active warehouse first."}</p>;
    return <form onSubmit={save}>
        <label>Reference<input className="filter" name="reference" defaultValue={reference} required maxLength={100}/></label>
        <div className="stock-pair">
            <label>{transfer?"From warehouse":"Warehouse"}
                <select name="source" value={source} required onChange={e=>{setSource(e.target.value);setLines([line()]);}}>
                    <option value="">Choose warehouse</option>
                    {warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
            </label>
            {transfer ? <label>To warehouse
                <select key={source} name="destination" required defaultValue="">
                    <option value="">Choose destination</option>
                    {warehouses.filter(w=>w.id!==source).map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
            </label> : <label>Adjustment type
                <select name="kind" value={kind} onChange={e=>setKind(e.target.value)}>
                    <option value="increase">Add stock</option><option value="decrease">Remove stock</option>
                    <option value="damage">Damaged stock</option><option value="loss">Lost stock</option>
                </select>
            </label>}
        </div>
        {source && !products.length && <p>No active products available for this operation.</p>}
        {lines.map((row,index)=>{
            const remaining=available.get(row.product_id)||0;
            const unit=products.find(p=>p.id===row.product_id)?.unit;
            return <div className="stock-line" key={row.key}>
                <label>Product<select required disabled={!source} value={row.product_id}
                    onChange={e=>update(row.key,{product_id:e.target.value,qty:""})}>
                    <option value="">Select product</option>
                    {products.map(p=><option key={p.id} value={p.id} disabled={lines.some(l=>l!==row&&l.product_id===p.id)}>
                        {p.name} · {p.sku}</option>)}
                </select>{row.product_id && <small>Available: {remaining} {unit}</small>}</label>
                <label>Quantity<input type="number" className="filter" min="0.001" step="0.001" required
                    max={transfer||kind!=="increase"?remaining:undefined} value={row.qty}
                    onChange={e=>update(row.key,{qty:e.target.value})}/></label>
                {transfer && <button type="button" disabled={lines.length===1} aria-label={"Remove product "+(index+1)}
                    onClick={()=>setLines(lines.filter(l=>l.key!==row.key))}><Trash2 size={17}/></button>}
            </div>;
        })}
        {transfer ? <button className="stock-add" type="button" disabled={lines.length>=products.length}
            onClick={()=>setLines([...lines,line()])}><Plus size={15}/> Add product</button>
            : <label>Reason<textarea className="filter" rows={2} name="reason" maxLength={500} required/></label>}
        <button className="primary" disabled={busy||!source||!products.length}>{transfer?"Submit for approval":"Record adjustment"}</button>
    </form>;
}

function Transfer({row,manage,approve,submit,busy}) {
    function action(next) {
        if (next==="cancelled" && !window.confirm("Cancel transfer "+row.transfer_no+"?")) return;
        submit("transfers/"+row.id+"/status","PUT",{status:next},row.transfer_no+" · "+describe(next));
    }
    return <>
        <p><strong>{row.source} → {row.destination}</strong> · {describe(row.status)}</p>
        <p>Requested by {row.creator||"—"} · {time(row.created_at)}</p>
        {row.approver && <p>Approved by {row.approver}</p>}
        {row.dispatcher && <p>Dispatched by {row.dispatcher}</p>}
        {row.receiver && <p>Received by {row.receiver}</p>}
        <div className="scroll"><table>
            <thead><tr><th>Product</th><th>SKU</th><th>Quantity</th></tr></thead>
            <tbody>{row.items.map(item=><tr key={item.sku}><td>{item.name}</td><td>{item.sku}</td>
                <td>{Number(item.quantity)} {item.unit}</td></tr>)}</tbody>
        </table></div>
        {row.status==="approved" && <p>Dispatch deducts stock from the source warehouse.</p>}
        {row.status==="in_transit" && <p>Receipt adds stock to the destination warehouse.</p>}
        <div className="actions">
            {["pending","approved"].includes(row.status) && <button disabled={busy} onClick={()=>action("cancelled")}>Cancel transfer</button>}
            {approve && row.status==="pending" && <button className="primary" disabled={busy} onClick={()=>action("approved")}>Approve transfer</button>}
            {manage && row.status==="approved" && <button className="primary" disabled={busy} onClick={()=>action("in_transit")}>Dispatch stock</button>}
            {manage && row.status==="in_transit" && <button className="primary" disabled={busy} onClick={()=>action("received")}>Confirm receipt</button>}
        </div>
    </>;
}

function StockDialog({editor,close,save,...props}) {
    const dialog=useRef(null);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState("");
    useEffect(()=>{dialog.current.showModal();},[]);
    async function submit(...args) {
        if (busy) return;
        setBusy(true);
        setError("");
        try { await save(...args); }
        catch (err) { setError(err.message);setBusy(false); }
    }
    return <dialog ref={dialog} aria-labelledby="stock-heading" onCancel={e=>busy?e.preventDefault():close()}>
        <div className="report-head"><h2 id="stock-heading">{editor.row?.transfer_no || (editor.transfer?"New transfer":"Adjust stock")}</h2>
            <button disabled={busy} aria-label="Close" onClick={close}><X size={19}/></button></div>
        {editor.row ? <Transfer {...props} {...{busy,submit}} row={editor.row}/> :
            <StockForm {...props} {...{busy,submit}} transfer={editor.transfer}/>}
        {error && <p className="problem" role="alert">{error}</p>}
    </dialog>;
}

export default function Inventory({data,user,headers,url,refresh,clearSession}) {
    const can=code=>user.permissions.includes(code);
    const manage=can("transfers.manage"), approve=can("transfers.approve");
    const [tab,setTab]=useState("Stock");
    const [warehouse,setWarehouse]=useState("");
    const [filter,setFilter]=useState("");
    const [notice,setNotice]=useState("");
    const [editor,setEditor]=useState(null);
    const transfers=tab==="Transfers" && (manage||approve);
    const movements=tab==="Movements";
    const tabs=manage||approve?["Stock","Movements","Transfers"]:["Stock","Movements"];
    const rows=transfers?data.transfers:movements?data.movements:data.stock;
    const choices=transfers?["pending","approved","in_transit","received","cancelled"]:
        movements?[...new Set(rows.map(r=>r.kind))]:["low_stock","out_of_stock"];
    const matches=rows.filter(row=>{
        if (warehouse && ![row.warehouse_id,row.source_id,row.destination_id].includes(warehouse)) return false;
        if (!filter) return true;
        if (transfers) return row.status===filter;
        if (movements) return row.kind===filter;
        return filter==="low_stock"?row.low:Number(row.available)===0;
    });
    async function save(path,method,body,message) {
        const response=await fetch(url+"/"+path,{method,headers:{...headers,"Content-Type":"application/json"},
            body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
        if (response.status===401) return clearSession("Your session ended. Please sign in again.");
        const result=await response.json();
        if (!response.ok) throw Error(result.message||"Unable to update inventory.");
        setEditor(null);
        setNotice(message);
        setFilter("");
        refresh();
    }
    return <article className="admin stock">
        <div className="user-tabs">{tabs.map(name=><button key={name} aria-pressed={tab===name}
            onClick={()=>{setTab(name);setFilter("");setNotice("");}}>{name}</button>)}</div>
        <div className="actions">
            <select aria-label="Warehouse filter" value={warehouse} onChange={e=>setWarehouse(e.target.value)}>
                <option value="">All warehouses</option>
                {data.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <select aria-label="Stock filter" value={filter} onChange={e=>setFilter(e.target.value)}>
                <option value="">{transfers?"All statuses":movements?"All movements":"All stock"}</option>
                {choices.map(value=><option key={value} value={value}>{describe(value)}</option>)}
            </select>
            {tab==="Stock" && can("inventory.adjust") && <button className="primary" onClick={()=>setEditor({transfer:false})}>Adjust stock</button>}
            {transfers && manage && <button className="primary" onClick={()=>setEditor({transfer:true})}>New transfer</button>}
        </div>
        {notice && <p role="status">{notice}</p>}
        {transfers ? <Records key="transfers" searchable rows={matches.map(row=>({...row,time:time(row.created_at),
            products:row.items.map(i=>i.name+" × "+Number(i.quantity)).join(", ")}))}
            columns={["transfer_no","source","destination","products","status","time"]}
            actions={row=><button onClick={()=>setEditor({row})}>View transfer</button>}/> :
        movements ? <Records key="movements" searchable rows={matches.map(row=>({
            time:time(row.created_at),product:row.product,sku:row.sku,warehouse:row.warehouse,
            movement:describe(row.kind),physical_change:Number(row.on_hand_delta),reserved_change:Number(row.reserved_delta),
            unit:row.unit,reference:row.reference,reason:row.reason,operator:row.actor
        }))}/> :
        <Records key="stock" searchable rows={matches.map(row=>({
            product:row.product,sku:row.sku,warehouse:row.warehouse,unit:row.unit,on_hand:row.on_hand,
            reserved:row.reserved,available:row.available,minimum_stock:row.minimum_stock,
            status:row.low?"Low stock":"—",updated:time(row.updated_at)
        }))}/>}
        {editor && <StockDialog {...{editor,data,warehouse,manage,approve,save}} close={()=>setEditor(null)}/>}
    </article>;
}
