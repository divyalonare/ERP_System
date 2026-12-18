import { useEffect, useRef } from "react";
import { MapPin, Package, Warehouse } from "lucide-react";
import "./delivery.css";

export function ParcelRoute() {
    return <span className="parcel-route" aria-hidden="true">
        <Warehouse size={19}/><i/><Package size={18}/><i/><MapPin size={19}/>
    </span>;
}

export function LoadingDock() {
    return <svg className="loading-dock" aria-hidden="true" viewBox="0 0 154 46"
        fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
        <path d="M2 42h147M8 42V18L33 5l25 13v24M4 18 33 3l29 15M16 42V21h34v21M16 25h34M16 29h34M29 14h8"/>
        <path d="M23 42V32h13v10m-6-10v4M61 42V30h15v12m-7-12v4"/>
        <g className="lift">
            <path d="M79 39h18V12h-3v24H79zM101 30V9h17l8 21m-18-10 4 10m-7-9 7-3"/>
            <rect x="78" y="21" width="14" height="14" rx="1" fill="var(--cream)"/>
            <path d="M85 22v4M81 32h4"/>
            <path d="M99 27h28q6 0 6 6v4H99z" fill="var(--coral)"/>
            <path d="M124 31h5M139 32h8m-10-5h5"/>
            {[106,126].map(x=><circle key={x} cx={x} cy="37" r="4.5" fill="var(--cream)" strokeWidth="3"/>)}
        </g>
    </svg>;
}

export function DeliveryTrack() {
    const track=useRef(null);
    useEffect(()=>{
        const road=track.current;
        let frame;
        function update(){
            frame=0;
            const distance=document.documentElement.scrollHeight-window.innerHeight;
            road.hidden=distance<=1;
            const progress=distance>0?Math.min(1,Math.max(0,window.scrollY/distance)):0;
            road.style.setProperty("--travel",progress*100+"%");
        }
        function schedule(){
            if(!frame) frame=requestAnimationFrame(update);
        }
        const observer=new ResizeObserver(schedule);
        observer.observe(document.body);
        window.addEventListener("scroll",schedule,{passive:true});
        window.addEventListener("resize",schedule);
        update();
        return ()=>{
            observer.disconnect();
            cancelAnimationFrame(frame);
            window.removeEventListener("scroll",schedule);
            window.removeEventListener("resize",schedule);
        };
    },[]);
    return <div className="delivery-track" ref={track} aria-hidden="true" hidden>
        <Package size={16}/><MapPin size={17}/>
        <svg className="delivery-truck" viewBox="0 0 26 44" fill="var(--cream)"
            stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
            <path d="M3 6v6m20-6v6M3 27v7m20-7v7" strokeWidth="3"/>
            <rect x="4" y="2" width="18" height="23" rx="2"/>
            <path d="M8 6v15m5-15v15m5-15v15" opacity=".32"/>
            <path d="M4 26h18v12q0 4-4 4H8q-4 0-4-4z" fill="var(--coral)"/>
            <path d="M7 32h12l1 5H6zM1 35h3m18 0h3" fill="#16213E"/>
            <path d="M7 39h3m6 0h3" stroke="#F9F9F9"/>
        </svg>
    </div>;
}
