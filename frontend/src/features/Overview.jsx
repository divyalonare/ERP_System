import { useEffect, useState } from "react";
import { BarChart, CartesianGrid, ResponsiveContainer, Bar, XAxis, YAxis, Tooltip, PieChart, Pie } from "recharts";
import { Package, Users, Warehouse, Truck, Wallet, Receipt, ShoppingBag, TriangleAlert, ClipboardList, Banknote, Clock } from "lucide-react";

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0 });
const metrics = {
    value: ["Stock value", Wallet], sales: ["Sales orders", ShoppingBag],
    purchase: ["Purchase orders", ClipboardList], receivable: ["Receivables", Banknote],
    products: ["Products", Package], low: ["Low-stock products", TriangleAlert],
    warehouses: ["Warehouses", Warehouse], customers: ["Customers", Users],
    suppliers: ["Suppliers", Truck], payable: ["Payables", Receipt], pending: ["Pending payments", Clock]
};
const monetary = ["value","receivable","payable","outstanding","selling_price","total","amount","paid","refunded","credit"];
const words = value => String(value).replaceAll("_"," ").replace(/^./,c => c.toUpperCase());
const format = (key,value) => value == null ? "—" : monetary.includes(key) ? currency.format(value)
    : ["available","reserved","on_hand","minimum_stock","shipped","net_sold","returned","physical_change","reserved_change"].includes(key) ? Number(value).toLocaleString("en-IN")
    : key==="is_active" ? (value ? "Active" : "Inactive")
    : key==="date" ? new Date(value+"T00:00:00").toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"})
    : ["status","payment_status","method","type"].includes(key) ? words(value) : value;

export function Records({ rows, columns, searchable=false, renderName, actions }) {
    const [search, setSearch] = useState("");
    const [page,setPage] = useState(0);
    const [sort,setSort] = useState({});
    const keys = columns || Object.keys(rows[0] || {});
    const filtered = rows.filter(row => keys.some(key =>
        String(format(key,row[key])).toLowerCase().includes(search.trim().toLowerCase())));
    if (sort.key) filtered.sort((a,b) => {
        const x=a[sort.key], y=b[sort.key];
        return sort.dir * (Number.isFinite(Number(x)) && Number.isFinite(Number(y))
            ? Number(x)-Number(y) : String(x).localeCompare(String(y)));
    });
    const limit = searchable ? 10 : 6;
    const current = Math.min(page, Math.max(0, Math.ceil(filtered.length/limit)-1));
    return <>
        {searchable && <input type="search" className="filter" placeholder="Search records" aria-label="Search records"
            value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}/>}
        {!filtered.length ? <p>{search ? "No matching records." : "No records to show."}</p> :
        <div className="scroll"><table><thead><tr>{keys.map(key=><th key={key}>
            <button onClick={()=>{setSort({key,dir:sort.key===key ? -sort.dir : 1});setPage(0);}}>
                {key==="is_active" ? "Status" : key==="party" ? "Customer / supplier" : words(key)}
                {sort.key===key && (sort.dir===1 ? " ↑" : " ↓")}
            </button>
        </th>)}{actions && <th>Actions</th>}</tr></thead>
        <tbody>{filtered.slice(current*limit,(current+1)*limit).map((row,i)=><tr key={i}>
            {keys.map(key=><td key={key}>{key==="name" && renderName ? renderName(row) : format(key,row[key])}</td>)}
            {actions && <td>{actions(row)}</td>}
        </tr>)}</tbody></table></div>}
        {filtered.length>limit && <div className="paging">
            <button disabled={!current} onClick={()=>setPage(current-1)}>Previous</button>
            {current+1} / {Math.ceil(filtered.length/limit)}
            <button disabled={(current+1)*limit>=filtered.length} onClick={()=>setPage(current+1)}>Next</button>
        </div>}
    </>;
}

const colors = ["var(--teal)","var(--coral)","var(--navy)"];
function Stock({stock}) {
    const data = stock.slice(0,2);
    if (stock.length>2) data.push({name:"Other warehouses", value:stock.slice(2).reduce((s,r)=>s+Number(r.value),0)});
    const parts = data.map((row,i)=>({...row,value:Number(row.value),fill:colors[i]}));
    return <article><h2>Stock by warehouse</h2>
        {parts.some(p=>p.value>0) ? <div className="donut">
            <PieChart width={164} height={164}>
                <Pie data={parts} dataKey="value" innerRadius={54} outerRadius={79} stroke="var(--cream)" strokeWidth={3} isAnimationActive={false}/>
            </PieChart>
            <div>{parts.map(row=><p key={row.name}><i style={{background:row.fill}}/>{row.name}<b>{currency.format(row.value)}</b></p>)}</div>
        </div> : <p>No stock value recorded.</p>}
    </article>;
}

const reportNames = {
    sellers:"Top-selling products", categories:"Inventory by category",
    warehouses:"Stock by warehouse", movements:"Stock movements",
    customers:"Customer outstanding", suppliers:"Supplier outstanding"
};

function ReportPanel({data,token,base,clearSession}) {
    const [selection,setSelection]=useState("");
    const [result,setResult]=useState({});
    const report=data.reports.includes(selection)?selection:data.reports[0];
    useEffect(()=>{
        if(!report) return;
        const controller=new AbortController();
        async function load(){
            try {
                const response=await fetch(base+"/dashboard/reports/"+report,{
                    headers:{Authorization:"Bearer "+token},
                    signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])
                });
                if(response.status===401) return clearSession("Please sign in again.");
                if(!response.ok) throw Error();
                const rows=await response.json();
                if(!controller.signal.aborted) setResult({data,report,rows});
            } catch {
                if(!controller.signal.aborted) setResult({data,report,error:true});
            }
        }
        load();
        return ()=>controller.abort();
    },[report,data,token,base]);
    if(!report) return null;
    return <article className="dashboard-detail">
        <div className="report-head"><h2>Detailed reports</h2>
            <select aria-label="Detailed report" value={report} onChange={event=>setSelection(event.target.value)}>
                {data.reports.map(key=><option key={key} value={key}>{reportNames[key]}</option>)}
            </select>
        </div>
        {report==="sellers" && <p>All-time quantities shipped minus customer returns.</p>}
        {result.report!==report || result.data!==data ? <p role="status">Loading report...</p> :
            result.error ? <p role="alert">Unable to load report. Refresh the dashboard to retry.</p> :
            <Records key={report} searchable rows={result.rows}/>}
    </article>;
}

export default function Overview({ data, token, base, clearSession }) {
    const [period,setPeriod] = useState(6);
    const {counts, months, stock, low, orders} = data;
    const keys = Object.keys(metrics).filter(key=>key in counts);
    const series = ["sales","purchase"].filter(key=>key in counts);
    return <>
        <div className="metrics">{keys.slice(0,4).map(key=>{
            const [name,Icon] = metrics[key];
            return <div key={key}><Icon size={23}/>{name}<strong>{format(key,counts[key])}</strong></div>;
        })}</div>
        {keys.length>4 && <div className="facts">{keys.slice(4).map(key=>
            <span key={key}>{metrics[key][0]} <b>{format(key,counts[key])}</b></span>)}</div>}
        <div className="reports">
            {months && <article>
                <div className="report-head"><h2>Order value</h2>
                    <select aria-label="Chart period" value={period} onChange={e=>setPeriod(Number(e.target.value))}>
                        {[3,6,12].map(n=><option key={n} value={n}>Last {n} months</option>)}
                    </select>
                </div>
                <div className="legend">{series.map(key=><span key={key}><i style={{background:colors[key==="sales"?0:1]}}/>{key==="sales"?"Sales":"Purchases"}</span>)}</div>
                <ResponsiveContainer width="100%" height={185}>
                    <BarChart data={months.slice(-period)} margin={{top:12,right:8}}>
                        <CartesianGrid vertical={false} stroke="var(--line)"/>
                        <XAxis dataKey="month" tickLine={false} axisLine={false} stroke="var(--navy)" fontSize={11}/>
                        <YAxis width={55} tickLine={false} axisLine={false} stroke="var(--navy)" fontSize={11}
                            tickFormatter={v=>"₹"+v.toLocaleString("en-IN",{notation:"compact"})}/>
                        <Tooltip cursor={false} contentStyle={{background:"var(--cream)",border:"1px solid var(--navy)"}}
                            itemStyle={{color:"var(--navy)"}} formatter={v=>currency.format(v)}/>
                        {series.map(key=><Bar key={key} dataKey={key} name={key==="sales"?"Sales":"Purchases"} maxBarSize={28}
                            fill={colors[key==="sales"?0:1]} radius={[4,4,0,0]} isAnimationActive={false}/>)}
                    </BarChart>
                </ResponsiveContainer>
            </article>}
            {stock && <Stock stock={stock}/>}
            {months && <article><h2>Recent orders</h2><Records rows={orders} columns={["order_no","type","status","total"]}/></article>}
            {low && <article><h2>Low stock</h2>{low.length ? <Records searchable rows={low} columns={["product","warehouse","available","minimum_stock"]}/> : <p>No low-stock alerts.</p>}</article>}
            <ReportPanel {...{data,token,base,clearSession}}/>
        </div>
    </>;
}
