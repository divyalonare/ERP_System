function Carton({ x, y, color = "var(--cream)" }) {
    return <g transform={`translate(${x} ${y})`} stroke="var(--navy)" strokeWidth="3">
        <rect width="65" height="55" rx="4" fill={color}/>
        <path d="M26 2v14l6-3 7 3V2" fill="var(--navy)" stroke="none"/>
        <path d="M10 39h17m-17 6h10"/>
    </g>;
}

export default function Warehouse() {
    return <svg className="warehouse" viewBox="0 0 540 365" aria-hidden="true"
        fill="none" strokeLinecap="round" strokeLinejoin="round">
        <g stroke="var(--teal)" strokeWidth="3">
            <path d="M44 304V112L197 32l151 80v30M31 109l166-88 164 88"/>
            <path d="M66 302V119h241v38M66 134h241M66 149h241M66 164h172"/>
            <path d="M79 105h214M372 126h83v37m-68-37V96h33v30m10-30h-52"/>
        </g>
        <circle cx="411" cy="51" r="22" fill="var(--coral)"/>
        <g stroke="var(--cream)" strokeWidth="3">
            <path d="M177 80h40m-40 9h40M14 305h507M50 324h98m260 0h51"/>
        </g>
        <Carton x={77} y={248}/><Carton x={142} y={248} color="var(--teal)"/>
        <Carton x={109} y={193} color="var(--coral)"/>
        <Carton x={231} y={162}/><Carton x={231} y={217}/>
        <g stroke="var(--navy)" strokeWidth="4">
            <path d="M223 276h85V137h12v148h-97z" fill="var(--cream)"/>
            <path d="M333 236v-80h60l28 80" stroke="var(--teal)" strokeWidth="10"/>
            <path d="M357 234l-10-26m-7 3 16-7M373 222h19v-24" stroke="var(--cream)" strokeWidth="6"/>
            <path d="M322 229h72l18-13h53q19 0 19 21v49H322z" fill="var(--coral)"/>
            <path d="M418 232h44m-44 9h44"/>
            <path d="M322 259h162v25H322z" fill="var(--teal)"/>
            {[352,452].map(x => <g key={x}>
                <circle cx={x} cy="279" r="25" fill="var(--cream)"/>
                <circle cx={x} cy="279" r="11" fill="var(--navy)"/>
            </g>)}
        </g>
    </svg>;
}
