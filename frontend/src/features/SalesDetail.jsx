import DownloadPdf from "./DownloadPdf";
import { useState } from "react";
import { Printer } from "lucide-react";

const money = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
const label = status => status.replaceAll("_"," ").replace(/^./,letter=>letter.toUpperCase());

export default function SalesDetail({order,user,save,busy,invoice,back,edit}) {
    const [shipping,setShipping]=useState(false);
    const [reference]=useState(()=>"SH-"+crypto.randomUUID());
    const can=code=>user.permissions.includes(code);
    const draft=order.status==="draft";
    const open=["confirmed","processing","partially_shipped"].includes(order.status);
    const closed=["shipped","delivered"].includes(order.status) ||
        (order.status==="cancelled" && order.items.some(i=>Number(i.shipped)>0));
    const document=invoice || order;
    const path="/"+order.id;
    function change(status) {
        if (status==="cancelled" && !window.confirm("Cancel "+order.order_no+"? Any unshipped reservation will be released.")) return;
        save(path+"/status","PUT",{status},order.order_no+" · "+label(status));
    }
    function submit(event) {
        event.preventDefault();
        const fields=new FormData(event.currentTarget);
        const items=order.items.map(i=>({order_item_id:i.id,qty:fields.get(i.id)})).filter(i=>Number(i.qty)>0);
        save(path+"/shipments","POST",{reference:fields.get("reference"),items},"Shipment recorded.");
    }
    return <>
        <p><strong>{document.customer}</strong> · {invoice?"Issued "+invoice.issued:order.warehouse+" · "+label(order.status)}</p>
        {invoice && <p>{[invoice.address,invoice.email,invoice.phone].filter(Boolean).join(" · ")}</p>}
        <p>{order.order_no} · Order date {order.date}</p>
        <div className="scroll"><table>
            <thead><tr><th>Product</th><th>Quantity</th>
                {!invoice && <th>{draft?"Available":"Shipped"}</th>}
                <th>Unit price</th><th>Discount</th><th>Tax</th><th>Total</th></tr></thead>
            <tbody>{document.items.map(row=><tr key={row.sku}>
                <td>{row.name}<small>{row.sku}</small></td><td>{Number(row.qty)} {row.symbol}</td>
                {!invoice && <td>{Number(draft?row.available:row.shipped)}</td>}
                {["unit_price","discount","tax","line_total"].map(k=><td key={k}>{money.format(row[k])}</td>)}
            </tr>)}</tbody>
        </table></div>
        <dl className="po-totals"><div><dt>{!invoice && order.status==="cancelled"?"Retained value":"Total"}</dt>
            <dd>{money.format(document.total)}</dd></div></dl>
        {invoice ? <div className="actions">
            <button onClick={back}>Back to order</button>
            <button className="primary" onClick={()=>window.print()}><Printer size={16}/>Print / Save PDF</button>
            <DownloadPdf record={invoice} invoice/>
        </div> : <>
            {order.shipments.map(s=><small key={s.reference}>Shipment {s.reference} · {new Date(s.shipped_at).toLocaleDateString("en-IN")}</small>)}
            {shipping ? <form onSubmit={submit}>
                <label>Shipment reference<input className="filter" name="reference" required maxLength={100} defaultValue={reference}/></label>
                <div className="po-grid">{order.items.filter(row=>Number(row.remaining)>0).map(row=>
                    <label key={row.id}>{row.name} · {Number(row.remaining)} {row.symbol} remaining
                        <input className="filter" name={row.id} type="number" min="0" step="0.001" max={row.remaining} defaultValue="0"/>
                    </label>)}</div>
                <div className="actions"><button type="button" onClick={()=>setShipping(false)}>Back</button>
                    <button className="primary" disabled={busy}>Post shipment</button></div>
            </form> : <div className="actions">
                {draft && can("sales.create") && <button onClick={edit} disabled={busy}>Edit draft</button>}
                {(draft||open) && can("sales.create") && <button disabled={busy} onClick={()=>change("cancelled")}>Cancel order</button>}
                {draft && can("sales.create") && <button className="primary" disabled={busy} onClick={()=>change("confirmed")}>Confirm order</button>}
                {order.status==="confirmed" && can("sales.ship") && <button disabled={busy} onClick={()=>change("processing")}>Start processing</button>}
                {open && can("sales.ship") && <button className="primary" disabled={busy} onClick={()=>setShipping(true)}>Ship products</button>}
                {order.status==="shipped" && can("sales.ship") && <button disabled={busy} onClick={()=>change("delivered")}>Mark delivered</button>}
                {closed && can("invoices.create") && <button className="primary" disabled={busy}
                    onClick={()=>save(path+"/invoice","POST",{})}>{order.invoice_no?"View invoice":"Generate invoice"}</button>}
            </div>}
        </>}
    </>;
}
