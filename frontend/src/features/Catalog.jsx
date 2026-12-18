import { useState, useRef, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Package, Plus, X } from "lucide-react";
import "./catalog.css";

const names = { products:"product", categories:"category", units:"unit" };
const money = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
const cap = word => word.charAt(0).toUpperCase()+word.slice(1);

function ProductInfo({item}) {
    const fields = {
        "Product ID":item.id, SKU:item.sku, Barcode:item.barcode, Category:item.category,
        Unit:item.unit, "Minimum stock":Number(item.minimum_stock)+" "+item.symbol,
        "Selling price":money.format(item.selling_price),
        ...(item.purchase_price && {"Purchase price":money.format(item.purchase_price)}),
        Status:item.is_active?"Active":"Inactive", Created:new Date(item.created_at).toLocaleDateString("en-IN")
    };
    return <>
        {item.image_url && <img className="preview" src={item.image_url} alt={item.name}/>}
        <dl>{Object.entries(fields).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value||"—"}</dd></div>)}</dl>
        <p>{item.description}</p>
    </>;
}

function Editor({page,mode,item,categories,units,close,save}) {
    const dialog = useRef(null);
    const [error,setError] = useState("");
    const [busy,setBusy] = useState(false);
    const product = page==="products";
    const edit = mode==="Edit" || mode==="Add";
    const title = mode==="View" ? item.name : mode+" "+names[page];
    useEffect(()=>{dialog.current.showModal();},[]);
    async function submit(event) {
        event.preventDefault();
        if (busy) return;
        const form = new FormData(event.currentTarget);
        setBusy(true);
        try {
            if (edit) {
                if (form.get("image")?.size>3145728) throw Error("Choose an image up to 3 MB.");
                if (!form.get("image")?.size) form.delete("image");
                await save(item.id ? "/"+item.id : "",item.id?"PUT":"POST",product?form:Object.fromEntries(form));
            } else if (mode==="Activate") {
                await save("/"+item.id+"/status","PATCH",{is_active:true});
            } else {
                await save("/"+item.id,"DELETE");
            }
            close();
        } catch(err) {
            setError(err.message);
            setBusy(false);
        }
    }
    function field(name,label,options={}) {
        return <label>{label}<input className="filter" name={name} defaultValue={item[name]??""} required {...options}/></label>;
    }
    function picker(name,label,options) {
        return <label>{label}<select className="filter" name={name} defaultValue={item[name]||""} required>
            <option value="">Choose {label.toLowerCase()}</option>
            {options.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>;
    }
    const price = {type:"number",min:0,step:"0.01"};
    return <dialog ref={dialog} aria-labelledby="catalog-title" onCancel={event=>busy?event.preventDefault():close()}>
        <div className="report-head"><h2 id="catalog-title">{title}</h2>
            <button aria-label="Close" onClick={close} disabled={busy}><X size={19}/></button>
        </div>
        {mode==="View" ? <ProductInfo item={item}/> : <form onSubmit={submit}>
            {edit ? <>
                {field("name",cap(names[page])+" name",{maxLength:product?150:100})}
                {page==="units" && field("symbol","Symbol",{maxLength:16})}
                {product && <>
                    <div className="pair">
                        {field("sku","SKU",{maxLength:64})}
                        {field("barcode","Barcode (optional)",{required:false,maxLength:100})}
                        {picker("category_id","Category",categories)}
                        {picker("unit_id","Unit",units)}
                        {field("purchase_price","Purchase price (₹)",price)}
                        {field("selling_price","Selling price (₹)",price)}
                        {field("minimum_stock","Minimum stock",{...price,step:"0.001",defaultValue:item.minimum_stock??0})}
                    </div>
                    <label>Product image (optional)
                        <input className="filter" type="file" name="image" accept="image/jpeg,image/png,image/webp"/>
                        <small>JPEG, PNG or WebP · Up to 3 MB</small>
                    </label>
                    {item.image_url && <label className="remove"><input type="checkbox" value="true" name="remove_image"/> Remove existing image</label>}
                </>}
                {page!=="units" && <label>Description (optional)<textarea className="filter" name="description"
                    maxLength={product?2000:1000} defaultValue={item.description||""}/></label>}
            </> : <p>{mode} <strong>{item.name}</strong>? {mode==="Deactivate" && "Existing orders and stock history will be preserved."}</p>}
            {error && <p className="problem" role="alert">{error}</p>}
            <div className="actions"><button type="button" onClick={close} disabled={busy}>Cancel</button>
                <button className="primary" disabled={busy}>{busy?"Saving…":mode==="Edit"?"Save changes":title}</button>
            </div>
        </form>}
    </dialog>;
}

export default function Catalog({page,data,user,headers,url,clearSession,refresh}) {
    const product = page==="products";
    const {items,categories,units} = data;
    const manage = user.permissions.includes(page+".manage");
    const canView = user.permissions.some(p=>["products.read","products.manage"].includes(p));
    const [filter,setFilter] = useSearchParams();
    const [query,setQuery] = useState("");
    const [status,setStatus] = useState("");
    const [sort,setSort] = useState({key:"name",dir:1});
    const [index,setIndex] = useState(0);
    const [editor,setEditor] = useState(null);
    const [notice,setNotice] = useState("");
    function open(mode,item={}) {setNotice("");setEditor({mode,item});}
    function select(key,value) {
        const next = new URLSearchParams(filter);
        if (value) next.set(key,value); else next.delete(key);
        setFilter(next,{replace:true});
        setIndex(0);
    }
    const rows = items.filter(row=>{
        const match=[row.name,row.sku,row.symbol,row.barcode,row.description].some(value=>value?.toLowerCase().includes(query.trim().toLowerCase()));
        if (!match) return false;
        if (!product) return !status || (status==="used") === (row.product_count>0);
        return (!status || String(row.is_active)===status) &&
            (!filter.get("category") || filter.get("category")===row.category_id) &&
            (!filter.get("unit") || filter.get("unit")===row.unit_id);
    }).sort((a,b)=>sort.dir*String(a[sort.key]).localeCompare(String(b[sort.key]),"en",{numeric:true}));
    const current=Math.min(index,Math.max(0,Math.ceil(rows.length/10)-1));

    async function save(path,method,body) {
        const multipart=body instanceof FormData;
        const response=await fetch(url+path,{method,headers:multipart?headers:{...headers,"Content-Type":"application/json"},
            body:multipart?body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
        if (response.status===401) return clearSession("Your session ended. Please sign in again.");
        if (!response.ok) throw Error((await response.json()).message || "Unable to save changes.");
        const result={Add:"created",Edit:"updated",Delete:"deleted",Deactivate:"deactivated",Activate:"activated"};
        setNotice(cap(names[page])+" "+result[editor.mode]+".");
        refresh();
    }
    function header(key,title) {
        return <th><button onClick={()=>{setIndex(0);setSort({key,dir:sort.key===key?-sort.dir:1});}}>
            {title}{sort.key===key && (sort.dir===1?" ↑":" ↓")}
        </button></th>;
    }
    return <article className="admin catalog">
        <div className="actions">
            <input type="search" className="filter" placeholder={product?"Search by product name or SKU":"Search "+page}
                aria-label={"Search "+page} value={query} onChange={e=>{setQuery(e.target.value);setIndex(0);}}/>
            {product && [["category",categories],["unit",units]].map(([key,list])=>
                <select key={key} aria-label={"Filter by "+key} value={filter.get(key)||""} onChange={e=>select(key,e.target.value)}>
                    <option value="">All {key==="unit"?"units":"categories"}</option>
                    {list.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
                </select>)}
            <select aria-label="Status" value={status} onChange={e=>{setStatus(e.target.value);setIndex(0);}}>
                <option value="">All statuses</option>
                {product?<><option value="true">Active</option><option value="false">Inactive</option></>
                    :<><option value="used">In use</option><option value="unused">Unused</option></>}
            </select>
            {manage && <button className="primary" onClick={()=>open("Add")} disabled={product&&(!categories.length||!units.length)}>
                <Plus size={16}/>Add {names[page]}</button>}
        </div>
        {product && manage && (!categories.length||!units.length) && <p>Create a category and a unit before adding products.</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="scroll"><table>
            <thead><tr>{header("name",cap(names[page]))}
                {product ? <>{header("category","Category")}{header("unit","Unit")}{header("selling_price","Selling price")}
                    {header("minimum_stock","Min. stock")}{header("is_active","Status")}</> :
                    <><th>{page==="units"?"Symbol":"Description"}</th>{header("product_count","Products")}</>}
                {manage && <th>Actions</th>}
            </tr></thead>
            <tbody>{rows.slice(current*10,current*10+10).map(row=><tr key={row.id}>
                {product ? <>
                    <td><button className="product-link" onClick={()=>open("View",row)}>
                        {row.image_url?<img alt="" src={row.image_url}/>:<Package size={28}/>}
                        <span>{row.name}<small>{row.sku}</small></span>
                    </button></td>
                    <td>{row.category}</td><td>{row.symbol}</td><td>{money.format(row.selling_price)}</td>
                    <td>{Number(row.minimum_stock)}</td><td><i style={{background:row.is_active?"var(--teal)":"var(--coral)"}}/>{row.is_active?"Active":"Inactive"}</td>
                </> : <>
                    <td><strong>{row.name}</strong></td><td className="description">{row.symbol||row.description||"—"}</td>
                    <td>{canView?<Link to={"/products?"+names[page]+"="+row.id}>{row.product_count} products</Link>:row.product_count}</td>
                </>}
                {manage && <td><button onClick={()=>open("Edit",row)}>Edit</button>
                    {product ? <button onClick={()=>open(row.is_active?"Deactivate":"Activate",row)}>{row.is_active?"Deactivate":"Activate"}</button>
                        : <button disabled={row.product_count>0} title={row.product_count?"Reassign products first":"Delete"}
                            onClick={()=>open("Delete",row)}>Delete</button>}
                </td>}
            </tr>)}</tbody>
        </table></div>
        {!rows.length && <p>No matching {page}.</p>}
        {rows.length>10 && <div className="paging"><button disabled={!current} onClick={()=>setIndex(current-1)}>Previous</button>
            {current+1} / {Math.ceil(rows.length/10)}<button disabled={(current+1)*10>=rows.length} onClick={()=>setIndex(current+1)}>Next</button></div>}
        {editor && <Editor {...editor} {...{page,categories,units,save}} close={()=>setEditor(null)}/>}
    </article>;
}
