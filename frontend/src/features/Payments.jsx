import { useEffect, useRef, useState } from "react";
import { Printer, X } from "lucide-react";
import "./purchasing.css";
import { Records } from "./Overview";

const money = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
const methods = {cash:"Cash",bank_transfer:"Bank transfer",upi:"UPI",cheque:"Cheque"};

function PaymentDialog({row,close,url,headers,clearSession,refresh}) {
    const ref=useRef(null);
    const [receipt,setReceipt]=useState(row.reference ? row : null);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState("");
    useEffect(()=>{ref.current.showModal();},[]);

    async function submit(event) {
        event.preventDefault();
        if(busy) return;
        const body=Object.fromEntries(new FormData(event.currentTarget));
        setBusy(true);
        setError("");
        try {
            const response=await fetch(url,{
                method:"POST",headers:{...headers,"Content-Type":"application/json"},
                body:JSON.stringify({...body,type:row.type,order_id:row.id}),
                signal:AbortSignal.timeout(15000)
            });
            if(response.status===401) return clearSession("Please sign in again.");
            const result=await response.json();
            if(!response.ok) return setError(result.message || "Unable to record payment.");
            setReceipt(result);
            refresh();
        } catch {
            setError("Payment outcome unknown. Check history before retrying with the same reference.");
        } finally {setBusy(false);}
    }

    const info=receipt || row;
    return <dialog ref={ref} aria-labelledby="payment-title" onCancel={e=>busy?e.preventDefault():close()}>
        <div className="report-head">
            <h2 id="payment-title">{receipt?"Payment receipt #"+receipt.id:"Record payment"}</h2>
            <button aria-label="Close" disabled={busy} onClick={close}><X size={18}/></button>
        </div>
        <p>{info.type==="customer"?"Received from":"Paid to"} <strong>{info.party}</strong></p>
        <p>Order {info.order_no}</p>
        {receipt ? <>
            <dl className="po-totals payment-receipt">
                <div><dt>Date</dt><dd>{receipt.date}</dd></div>
                <div><dt>Reference</dt><dd>{receipt.reference}</dd></div>
                <div><dt>Method</dt><dd>{methods[receipt.method]}</dd></div>
                <div><dt>Amount</dt><dd>{money.format(receipt.amount)}</dd></div>
            </dl>
            <div className="actions"><button className="primary" onClick={()=>window.print()}><Printer size={16}/>Print / Save PDF</button></div>
        </> : <form onSubmit={submit}>
            <p>Outstanding <strong>{money.format(row.outstanding)}</strong></p>
            <div className="po-grid">
                <label>Amount (INR)<input className="filter" name="amount" type="number" step="0.01" min="0.01"
                    max={row.outstanding} defaultValue={row.outstanding} required/></label>
                <label>Method<select name="method" required defaultValue="">
                    <option value="" disabled>Select method</option>
                    {Object.entries(methods).map(([key,name])=><option key={key} value={key}>{name}</option>)}
                </select></label>
            </div>
            <label>Unique payment reference<input className="filter" name="reference" required maxLength={80}/></label>
            {error && <p role="alert" className="problem">{error}</p>}
            <button className="primary" disabled={busy}>{busy?"Saving...":"Save payment"}</button>
        </form>}
    </dialog>;
}

export default function Payments({data,user,...props}) {
    const [history,setHistory]=useState(false);
    const [row,setRow]=useState(null);
    const canPay=order=>user.permissions.includes("payments."+order.type) && Number(order.outstanding)>0;
    return <article className="admin purchasing payments">
        <div className="actions">
            <button aria-pressed={!history} onClick={()=>setHistory(false)}>Order balances</button>
            <button aria-pressed={history} onClick={()=>setHistory(true)}>Payment history</button>
        </div>
        {history ? <Records key="history" searchable rows={data.history}
            columns={["date","reference","type","party","order_no","method","amount"]}
            actions={payment=><button onClick={()=>setRow(payment)}>Receipt</button>}/> :
            <Records key="balances" searchable rows={data.orders}
                columns={["order_no","type","party","total","paid","refunded","credit","outstanding","payment_status"]}
                actions={data.orders.some(canPay) ? order=>canPay(order) &&
                    <button onClick={()=>setRow(order)}>Record payment</button> : undefined}/>}
        {row && <PaymentDialog {...props} row={row} close={()=>setRow(null)}/>}
    </article>;
}
