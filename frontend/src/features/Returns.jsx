import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Records } from "./Overview";
import "./purchasing.css";

const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});

function ReturnForm({row,close,save,url,headers,clearSession}) {
    const dialog=useRef(null);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState("");
    const [qty,setQty]=useState("");
    const [reason,setReason]=useState("");
    const sales=row.type==="sales";
    useEffect(()=>{dialog.current.showModal();},[]);

    async function submit(event) {
        event.preventDefault();
        if(busy) return;
        const fields=Object.fromEntries(new FormData(event.currentTarget));
        setBusy(true);
        setError("");
        try {
            const response=await fetch(url,{
                method:"POST",headers:{...headers,"Content-Type":"application/json"},
                signal:AbortSignal.timeout(15000),
                body:JSON.stringify({...fields,type:row.type,order_id:row.order_id,product_id:row.product_id,
                    resalable:fields.condition==="resalable",reason:reason==="Other"?fields.note:reason})
            });
            if(response.status===401) return clearSession("Please sign in again.");
            const result=await response.json();
            if(!response.ok) return setError(result.message || "Unable to record return.");
            save(result);
        } catch {
            setError("Check return history before retrying with the same reference.");
        } finally {setBusy(false);}
    }

    return <dialog ref={dialog} aria-labelledby="return-title" onCancel={e=>busy?e.preventDefault():close()}>
        <div className="report-head">
            <h2 id="return-title">{sales?"Customer return":"Supplier return"}</h2>
            <button aria-label="Close" disabled={busy} onClick={close}><X size={18}/></button>
        </div>
        <p>{row.order_no} / {row.party}</p>
        <strong>{row.product} ({row.sku})</strong>
        <p>{row.warehouse} / Up to {Number(row.remaining)} units</p>
        <form onSubmit={submit}>
            <div className="po-grid">
                <label>Quantity<input className="filter" required name="qty" type="number" step="0.001" min="0.001"
                    max={row.remaining} value={qty} onChange={e=>setQty(e.target.value)}/></label>
                <label>Return reference<input className="filter" required name="reference" maxLength={80}/></label>
            </div>
            <label>Reason<select required name="reason" value={reason} onChange={e=>setReason(e.target.value)}>
                <option value="" disabled>Select reason</option>
                {["Damaged","Defective","Wrong product","Excess quantity","Other"].map(item=><option key={item}>{item}</option>)}
            </select></label>
            {reason==="Other" && <label>Describe the reason<input className="filter" name="note" maxLength={300} required/></label>}
            {sales && <label>Condition<select name="condition" required defaultValue="">
                <option value="" disabled>Select condition</option>
                <option value="resalable">Resalable - add to stock</option>
                <option value="unsalable">Unsalable - keep out of stock</option>
            </select></label>}
            <label>Settlement<select name="settlement" required defaultValue="">
                <option value="" disabled>Select settlement</option>
                <option value="credit">Order credit</option>
                <option value="refund" disabled={Number(row.refundable)<=0}>{sales?"Refund issued":"Refund received"}</option>
            </select></label>
            <p>Unrefunded payments: {money.format(row.refundable)}</p>
            {Number(qty)>0 && <p>Estimated return value: <strong>{money.format(row.line_total/row.qty*(Number(row.returned)+Number(qty))-row.value_returned)}</strong></p>}
            {error && <p role="alert" className="problem">{error}</p>}
            <button className="primary" disabled={busy}>{busy?"Saving...":"Post return"}</button>
        </form>
    </dialog>;
}

export default function Returns({data,user,refresh,...props}) {
    const editable=user.permissions.some(p=>["sales.returns","purchases.returns"].includes(p));
    const [history,setHistory]=useState(!editable);
    const [row,setRow]=useState(null);
    const [message,setMessage]=useState("");
    function save(result) {
        setRow(null);
        setMessage("Return "+result.reference+" recorded for "+money.format(result.amount)+".");
        setHistory(true);
        refresh();
    }
    return <article className="admin purchasing payments">
        {editable && <div className="actions">
            <button aria-pressed={!history} onClick={()=>{setMessage("");setHistory(false);}}>Eligible products</button>
            <button aria-pressed={history} onClick={()=>setHistory(true)}>Return history</button>
        </div>}
        {message && <p role="status">{message}</p>}
        {history ? <Records key="history" rows={data.history} searchable
            columns={["date","reference","type","order_no","party","product","sku","qty","reason","stock","warehouse","settlement","amount"]}/> :
            <Records key="eligible" rows={data.eligible} searchable
                columns={["order_no","type","party","warehouse","product","sku","returned","remaining"]}
                actions={item=><button onClick={()=>setRow(item)}>Return product</button>}/>}
        {row && <ReturnForm {...props} row={row} save={save} close={()=>setRow(null)}/>}
    </article>;
}
