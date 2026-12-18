import { useState } from "react";
import { Download } from "lucide-react";

export default function DownloadPdf({record,invoice=false}) {
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState(false);
    async function download() {
        setBusy(true);
        setError(false);
        try {
            const [{jsPDF},{autoTable}]=await Promise.all([import("jspdf"),import("jspdf-autotable")]);
            const doc=new jsPDF();
            const number=invoice?record.invoice_no:record.order_no;
            const title=invoice?"Invoice":"Purchase order";
            doc.setFontSize(17);
            doc.text("Mini ERP  /  "+title+" "+number,14,20);
            doc.setFontSize(10);
            const details=invoice ?
                [record.customer,record.address,record.email,record.phone,"Order "+record.order_no+"   Issued "+record.issued] :
                [record.supplier,record.warehouse,"Order date "+record.date+"   Expected delivery "+(record.expected_delivery||"unspecified"),record.status.replaceAll("_"," ")];
            const lines=doc.splitTextToSize(details.filter(Boolean).join("\n"),180);
            doc.text(lines,14,30);
            autoTable(doc,{
                startY:35+lines.length*4.5,
                head:[["Product / SKU","Quantity","Unit price","Discount","Tax","Total (INR)"]],
                body:record.items.map(row=>[row.name+"\n"+row.sku,Number(row.qty)+" "+row.symbol,
                    ...["unit_price","discount","tax","line_total"].map(key=>Number(row[key]).toFixed(2))]),
                foot:[[{content:record.status==="cancelled"?"Retained value (INR)":"Total (INR)",colSpan:5},Number(record.total).toFixed(2)]],
                showFoot:"lastPage",styles:{fontSize:9},headStyles:{fillColor:"#16213E"},footStyles:{fillColor:"#16213E"}
            });
            doc.save(number+".pdf");
        } catch {
            setError(true);
        } finally { setBusy(false); }
    }
    return <>
        <button type="button" disabled={busy} onClick={download}><Download size={16}/>Download PDF</button>
        {error && <span role="alert">Download failed. Use Print / Save PDF.</span>}
    </>;
}
