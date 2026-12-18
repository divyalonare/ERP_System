import DownloadPdf from "./DownloadPdf";
import { useEffect, useRef, useState } from "react";
import { Plus, Printer, Trash2, X } from "lucide-react";
import SalesDetail from "./SalesDetail";
import { Records } from "./Overview";
import "./purchasing.css";

const money = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
const statuses = ["draft","pending_approval","approved","partially_received","received","cancelled"];
const label = status => status.replaceAll("_"," ").replace(/^./,c=>c.toUpperCase());
const blank = () => ({key:crypto.randomUUID(),product_id:"",qty:"1",unit_price:"",discount:"0",tax:"0"});
const round = value => Math.round((value+Number.EPSILON)*100)/100;
function amounts(lines) {
    const subtotal=lines.reduce((sum,line)=>sum+round(line.qty*line.unit_price),0);
    const discount=lines.reduce((sum,line)=>sum+Number(line.discount),0);
    const tax=lines.reduce((sum,line)=>sum+Number(line.tax),0);
    return {subtotal,discount,tax,total:round(subtotal-discount+tax)};
}
function Totals({lines}) {
    return <dl className="po-totals">{Object.entries(amounts(lines)).map(([key,value])=>
        <div key={key}><dt>{label(key)}</dt><dd>{money.format(value)}</dd></div>)}</dl>;
}

function Draft({order,options,save,busy,sales,request}) {
    const [lines,setLines]=useState(()=>order?.items.map(row=>({...row,key:row.id})) || [blank()]);
    const [date,setDate]=useState(order?.date || options.today);
    const [requestId]=useState(()=>crypto.randomUUID());
    const {warehouses,products}=options;
    const suppliers=sales?options.customers:options.suppliers;
    const [warehouseId,setWarehouseId]=useState(order?.warehouse_id||"");
    const [stock,setStock]=useState(null);
    useEffect(()=>{
        if (!sales || !warehouseId) return;
        let live=true;
        async function load() {
            try {
                const result=await request("/availability/"+warehouseId);
                if (live) setStock(result);
            } catch {
                if (live) setStock(false);
            }
        }
        load();
        const timer=setInterval(load,15000);
        return ()=>{live=false;clearInterval(timer);};
    },[sales,warehouseId]);
    if (!products.length || !suppliers.length || !warehouses.length)
        return <p>Set up an active {sales?"customer":"supplier"}, warehouse and product before creating an order.</p>;
    function update(key,field,value) {
        setLines(old=>old.map(row=>{
            if (row.key!==key) return row;
            const next={...row,[field]:value};
            if (field==="product_id") next.unit_price=products.find(p=>p.id===value)?.price??"";
            return next;
        }));
    }
    function submit(event) {
        event.preventDefault();
        const body=Object.fromEntries(new FormData(event.currentTarget));
        body.items=lines.map(({product_id,qty,unit_price,discount,tax})=>({product_id,qty,unit_price,discount,tax}));
        body.request_id=requestId;
        save(order?"/"+order.id:"",order?"PUT":"POST",body,"Draft saved");
    }
    return <form onSubmit={submit}>
        <div className="po-grid">
            <label>{sales?"Customer":"Supplier"}<select name={sales?"customer_id":"supplier_id"} required defaultValue={(sales?order?.customer_id:order?.supplier_id)||""}>
                <option value="">Select {sales?"customer":"supplier"}</option>
                {suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
            <label>Warehouse<select name="warehouse_id" required value={warehouseId} onChange={e=>{setWarehouseId(e.target.value);setStock(null);}}>
                <option value="">Select warehouse</option>
                {warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
            </select></label>
            <label>Order date<input className="filter" name="order_date" type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label>
            {!sales && <label>Expected delivery<input className="filter" name="expected_delivery" type="date" min={date} defaultValue={order?.expected_delivery||""}/></label>}
        </div>
        {lines.map((row,index)=><div key={row.key}><div className="po-line">
            <label>Product<select value={row.product_id} required onChange={e=>update(row.key,"product_id",e.target.value)}>
                <option value="">Select product</option>
                {products.map(p=><option key={p.id} value={p.id} disabled={lines.some(other=>other!==row && other.product_id===p.id)}>
                    {p.name} · {p.sku} ({p.unit})
                </option>)}
            </select></label>
            {[["qty","Quantity"],["unit_price","Price ₹"],["discount","Discount ₹"],["tax","Tax ₹"]].map(([field,title])=>
                <label key={field}>{title}<input className="filter" type="number" required
                    min={field==="qty"?0.001:0} step={field==="qty"?0.001:0.01}
                    max={field==="discount"?round(row.qty*row.unit_price):undefined}
                    value={row[field]} onChange={e=>update(row.key,field,e.target.value)}/></label>)}
            <strong>{money.format(amounts([row]).total)}</strong>
            <button type="button" disabled={lines.length===1} aria-label={"Remove line "+(index+1)}
                onClick={()=>setLines(lines.filter(x=>x.key!==row.key))}><Trash2 size={17}/></button>
        </div>
        {sales && row.product_id && warehouseId && <small className={stock && Number(row.qty)>Number(stock[row.product_id]||0)?"problem":""}>
            {stock===false?"Availability unavailable. Stock will be checked at confirmation.":stock===null?"Checking stock…":
                "Available: "+Number(stock[row.product_id]||0)+" "+(products.find(p=>p.id===row.product_id)?.unit||"")+
                (Number(row.qty)>Number(stock[row.product_id]||0)?" · Reduce quantity before confirming.":"")}
        </small>}
        </div>)}
        <button type="button" className="po-add" disabled={lines.length>=products.length} onClick={()=>setLines([...lines,blank()])}><Plus size={16}/> Add product</button>
        <Totals lines={lines}/>
        <button className="primary" disabled={busy}>Save draft</button>
    </form>;
}

function Detail({order,user,save,busy,edit}) {
    const [receive,setReceive]=useState(false);
    const [reference]=useState(()=>"GR-"+crypto.randomUUID());
    const can=permission=>user.permissions.includes("purchases."+permission);
    const draft=order.status==="draft";
    const pending=order.status==="pending_approval";
    const open=["approved","partially_received"].includes(order.status);
    function status(next) {
        if (next==="cancelled" && !window.confirm("Cancel "+order.order_no+"? Any goods already received will remain in stock.")) return;
        save("/"+order.id+"/status","PUT",{status:next},order.order_no+" · "+label(next));
    }
    function submit(event) {
        event.preventDefault();
        const form=new FormData(event.currentTarget);
        const items=order.items.map(row=>({order_item_id:row.id,qty:form.get(row.id)})).filter(row=>Number(row.qty)>0);
        save("/"+order.id+"/receipts","POST",{reference:form.get("reference"),items},"Goods received");
    }
    return <>
        <p><strong>{order.supplier}</strong> · {order.warehouse} · {label(order.status)}</p>
        <p>Order date {order.date} · Expected delivery {order.expected_delivery||"unspecified"}</p>
        <div className="scroll"><table>
            <thead><tr>{["Product","Ordered","Received","Unit price","Discount","Tax","Total"].map(col=><th key={col}>{col}</th>)}</tr></thead>
            <tbody>{order.items.map(row=><tr key={row.id}>
                <td>{row.name}<small>{row.sku}</small></td><td>{Number(row.qty)} {row.symbol}</td><td>{Number(row.received)}</td>
                {["unit_price","discount","tax","line_total"].map(k=><td key={k}>{money.format(row[k])}</td>)}
            </tr>)}</tbody>
        </table></div>
        <Totals lines={order.items}/>
        {order.status==="cancelled" && <p>Retained order value {money.format(order.total)}</p>}
        {order.receipts.map(row=><small key={row.reference}>Receipt {row.reference} · {new Date(row.received_at).toLocaleDateString("en-IN")}</small>)}
        {receive ? <form onSubmit={submit}>
            <label>Receipt reference<input className="filter" name="reference" required maxLength={100} defaultValue={reference}/></label>
            <div className="po-grid">{order.items.filter(row=>Number(row.remaining)>0).map(row=>
                <label key={row.id}>{row.name} · {Number(row.remaining)} {row.symbol} remaining
                    <input className="filter" name={row.id} type="number" min="0" step="0.001" max={row.remaining} defaultValue="0"/>
                </label>)}</div>
            <div className="actions"><button type="button" onClick={()=>setReceive(false)}>Back</button>
                <button className="primary" disabled={busy}>Post receipt</button></div>
        </form> : <div className="actions">
            <button onClick={()=>window.print()}><Printer size={16}/> Print / Save PDF</button>
            <DownloadPdf record={order}/>
            {draft && can("create") && <button onClick={edit}>Edit draft</button>}
            {((draft||pending)&&can("create") || open&&can("approve")) &&
                <button disabled={busy} onClick={()=>status("cancelled")}>Cancel order</button>}
            {draft && can("create") && <button className="primary" disabled={busy} onClick={()=>status("pending_approval")}>Submit for approval</button>}
            {pending && can("approve") && <button className="primary" disabled={busy} onClick={()=>status("approved")}>Approve order</button>}
            {open && can("receive") && <button className="primary" onClick={()=>setReceive(true)}>Receive goods</button>}
        </div>}
    </>;
}

function Editor({item,warehouse,user,request,close,done,sales,refresh}) {
    const ref=useRef(null);
    const [order,setOrder]=useState(null);
    const [invoice,setInvoice]=useState(null);
    const [editing,setEditing]=useState(!item);
    const [options,setOptions]=useState(null);
    const [problem,setProblem]=useState("");
    const [busy,setBusy]=useState(false);
    useEffect(()=>{ref.current.showModal();},[]);
    useEffect(()=>{
        if (warehouse) return;
        let live=true;
        request(editing?"/options":"/"+item.id).then(result=>{
            if (live) (editing?setOptions:setOrder)(result);
        }).catch(err=>{if(live)setProblem(err.message);});
        return ()=>{live=false;};
    },[editing]);
    async function save(path,method,body,message) {
        if (busy) return;
        setBusy(true);
        setProblem("");
        try {
            const result=await request(path,method,body);
            if (sales && result.invoice_no) {
                setInvoice(result);
                setOrder(old=>({...old,invoice_no:result.invoice_no}));
                setBusy(false);
                refresh();
                return;
            }
            done(result.order_no?result.order_no+" · "+message:message);
        } catch(err) {
            setProblem(err.message);
            setBusy(false);
        }
    }
    const title=invoice?"Invoice "+invoice.invoice_no:sales?(item?"Sales order "+item.order_no:"New sales order"):warehouse?(item?"Edit warehouse":"Add warehouse"):item?"Purchase order "+item.order_no:"New purchase order";
    return <dialog ref={ref} aria-labelledby="purchase-title" onCancel={e=>busy?e.preventDefault():close()}>
        <div className="report-head"><h2 id="purchase-title">{title}</h2>
            <button onClick={close} disabled={busy} aria-label="Close"><X size={19}/></button>
        </div>
        {warehouse ? <form onSubmit={e=>{
            e.preventDefault();
            save(item?"/"+item.id:"",item?"PUT":"POST",Object.fromEntries(new FormData(e.currentTarget)),"Warehouse saved");
        }}>
            <label>Warehouse name<input name="name" required maxLength={150} className="filter" defaultValue={item?.name}/></label>
            <label>Address<textarea className="filter" name="address" maxLength={1000} defaultValue={item?.address}/></label>
            <button className="primary" disabled={busy}>Save warehouse</button>
        </form> : editing && options ? <Draft {...{order,options,save,busy,sales,request}}/> :
        !editing && order && sales ? <SalesDetail {...{order,user,save,busy,invoice}} back={()=>setInvoice(null)} edit={()=>setEditing(true)}/> :
        !editing && order ? <Detail {...{order,user,save,busy}} edit={()=>setEditing(true)}/> :
        !problem && <p>Loading…</p>}
        {problem && <p className="problem" role="alert">{problem}</p>}
    </dialog>;
}

export default function Purchasing({page,data,user,headers,url,refresh,clearSession}) {
    const [editor,setEditor]=useState(null);
    const [notice,setNotice]=useState("");
    const [filter,setFilter]=useState("");
    const warehouse=page==="warehouses";
    const sales=page==="sales";
    const choices=sales?["draft","confirmed","processing","partially_shipped","shipped","delivered","cancelled"]:statuses;
    const create=user.permissions.includes(warehouse?"warehouses.manage":sales?"sales.create":"purchases.create");
    async function request(path,method="GET",body) {
        const response=await fetch(url+path,{method,headers:{...headers,"Content-Type":"application/json"},
            body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
        if (response.status===401) clearSession("Your session ended. Please sign in again.");
        const result=await response.json();
        if (!response.ok) throw Error(result.message||"Unable to complete request.");
        return result;
    }
    function done(message) {
        setEditor(null);
        setNotice(message);
        refresh();
    }
    return <article className={"admin purchasing"+(warehouse?" warehouse-form":"")}>
        <div className="actions">
            {!warehouse && <select aria-label="Order status" value={filter} onChange={e=>setFilter(e.target.value)}>
                <option value="">All statuses</option>{choices.map(s=><option key={s} value={s}>{label(s)}</option>)}
            </select>}
            {create && <button className="primary" onClick={()=>setEditor({})}><Plus size={16}/>{warehouse?"Add warehouse":sales?"New sales order":"New purchase order"}</button>}
        </div>
        {notice && <p role="status">{notice}</p>}
        <Records searchable rows={filter?data.filter(row=>row.status===filter):data}
            columns={sales?["order_no","customer","warehouse","date","status","total","invoice_no"]:warehouse?["name","address","is_active"]:["order_no","supplier","warehouse","date","expected_delivery","status","total"]}
            actions={!warehouse||create ? row=><button onClick={()=>setEditor({item:row})}>{warehouse?"Edit":"View order"}</button>:null}/>
        {editor && <Editor {...editor} {...{warehouse,user,request,done,sales,refresh}} close={()=>setEditor(null)}/>}
    </article>;
}
