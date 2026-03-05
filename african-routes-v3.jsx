import { useState, useMemo, useRef } from "react";

// ── RNG ───────────────────────────────────────────────────────────────────────
const mulberry32 = (seed) => {
  let a = seed;
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const todaySeed = () => {
  const d = new Date();
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
};

// ── Data ──────────────────────────────────────────────────────────────────────
const BASE_TRAVEL = 40;
const FLEET_SURCHARGE = 8;   // per extra vehicle beyond 1
const START_CASH  = 1000;
const MAX_FLEET   = 5;

const VEHICLES = [
  { id:"bicycle",  label:"Bicycle",      icon:"🚲", slots:5,   cost:0,    drain:2,  riskMod:0.5  },
  { id:"motorbike",label:"Motorbike",    icon:"🛵", slots:14,  cost:200,  drain:3,  riskMod:0.75 },
  { id:"pickup",   label:"Pickup Truck", icon:"🛻", slots:28,  cost:500,  drain:5,  riskMod:1.0  },
  { id:"lorry",    label:"Small Lorry",  icon:"🚛", slots:50,  cost:1200, drain:8,  riskMod:1.3  },
  { id:"biglorry", label:"Large Lorry",  icon:"🚚", slots:80,  cost:2800, drain:11, riskMod:1.6  },
  { id:"semi",     label:"Semi Truck",   icon:"🚜", slots:120, cost:5500, drain:15, riskMod:2.0  },
];

const CITIES = [
  { id:"lagos",   name:"Lagos",         country:"Nigeria",  flag:"🇳🇬" },
  { id:"nairobi", name:"Nairobi",       country:"Kenya",    flag:"🇰🇪" },
  { id:"accra",   name:"Accra",         country:"Ghana",    flag:"🇬🇭" },
  { id:"addis",   name:"Addis Ababa",   country:"Ethiopia", flag:"🇪🇹" },
  { id:"dar",     name:"Dar es Salaam", country:"Tanzania", flag:"🇹🇿" },
  { id:"kigali",  name:"Kigali",        country:"Rwanda",   flag:"🇷🇼" },
];

// Goods: electronics rebalanced (no dominant route), gold+diamonds added as premium alternatives
const GOODS = [
  { id:"coffee",     name:"Coffee Beans",    icon:"☕", base:120, premium:false },
  { id:"cloth",      name:"Kente Cloth",     icon:"🧵", base:80,  premium:false },
  { id:"electronics",name:"Electronics",     icon:"📱", base:190, premium:false },
  { id:"cocoa",      name:"Cocoa Beans",     icon:"🍫", base:65,  premium:false },
  { id:"spices",     name:"Spice Mix",       icon:"🌶️", base:50,  premium:false },
  { id:"gold",       name:"Gold Bullion",    icon:"🏅", base:420, premium:true  },
  { id:"diamonds",   name:"Rough Diamonds",  icon:"💎", base:570, premium:true  },
  { id:"crafts",     name:"Artisan Crafts",  icon:"🎨", base:72,  premium:false },
];

// Centre-point modifiers. These drift ±25% each turn so no route stays dominant.
// Electronics: Lagos 0.96/Addis 1.08 (was 0.90/1.20 — gap cut from 33% to 12%)
// Gold: Accra 0.62 (mining) → Nairobi 1.32 / Lagos 1.28 (different corridor)
// Diamonds: Dar 0.60 (mining) → Lagos 1.38 / Accra 1.18 (another corridor)
const BASE_MODS = {
  lagos:   { coffee:1.10, cloth:0.90, electronics:0.96, cocoa:1.08, spices:1.05, gold:1.28, diamonds:1.38, crafts:1.02 },
  nairobi: { coffee:0.80, cloth:1.02, electronics:1.08, cocoa:1.14, spices:0.92, gold:1.32, diamonds:1.08, crafts:0.90 },
  accra:   { coffee:1.05, cloth:0.96, electronics:1.10, cocoa:0.68, spices:1.08, gold:0.62, diamonds:1.18, crafts:1.06 },
  addis:   { coffee:0.62, cloth:0.94, electronics:1.08, cocoa:1.02, spices:0.84, gold:0.88, diamonds:0.90, crafts:1.22 },
  dar:     { coffee:0.92, cloth:0.78, electronics:1.06, cocoa:1.05, spices:0.72, gold:0.82, diamonds:0.60, crafts:0.92 },
  kigali:  { coffee:0.84, cloth:1.10, electronics:0.98, cocoa:0.95, spices:1.04, gold:0.94, diamonds:0.86, crafts:0.68 },
};

const MODES = [
  { id:"sprint",   label:"Daily Sprint",  turns:8,   icon:"⚡", desc:"8 turns — tight, high stakes, one bad route hurts." },
  { id:"longhaul", label:"Long Haul",     turns:50,  icon:"🛣️", desc:"50 turns — build a fleet, compound your gains." },
  { id:"infinite", label:"Merchant King", turns:999, icon:"♾️", desc:"No limit — score climbs, events get wilder." },
  { id:"crisis",   label:"Crisis Mode",   turns:20,  icon:"🔥", desc:"20 turns — heavy events, brutal penalties." },
];

// ── Price Engine ──────────────────────────────────────────────────────────────
function makeBasePrices(dailySeed) {
  const r = mulberry32(dailySeed);
  const p = {};
  CITIES.forEach(c => {
    p[c.id] = {};
    GOODS.forEach(g => {
      const v = 0.86 + r() * 0.28;
      p[c.id][g.id] = Math.round(g.base * BASE_MODS[c.id][g.id] * v);
    });
  });
  return p;
}

// Per-turn effective prices: base × price-drift(±15%) × mod-drift(±25%)
// Wide mod drift means city advantages rotate — no single route stays optimal
function calcPrices(basePrices, turnNum) {
  const r = mulberry32(todaySeed() * 997 + turnNum * 83 + 41);
  const p = {};
  CITIES.forEach(c => {
    p[c.id] = {};
    GOODS.forEach(g => {
      const pDrift = 1 + (r() * 2 - 1) * 0.15;
      const mDrift = 1 + (r() * 2 - 1) * 0.25;
      p[c.id][g.id] = Math.max(8, Math.round(basePrices[c.id][g.id] * pDrift * (0.6 + mDrift * 0.4)));
    });
  });
  return p;
}

// Market shocks: 2–4 city/good combos spike or crash this turn (futures-style)
function calcShocks(turnNum) {
  const r = mulberry32(todaySeed() * 503 + turnNum * 67);
  const s = {};
  const count = 2 + Math.floor(r() * 3);
  for (let i = 0; i < count; i++) {
    const cid = CITIES[Math.floor(r() * CITIES.length)].id;
    const gid = GOODS[Math.floor(r() * GOODS.length)].id;
    const up  = r() > 0.42;
    const mult = up ? 1.22 + r() * 0.28 : 0.58 + r() * 0.22;
    if (!s[cid]) s[cid] = {};
    s[cid][gid] = mult;
  }
  return s;
}

// ── Events (% of net worth) ───────────────────────────────────────────────────
const EVENTS = [
  {
    id:"breakdown", icon:"🔧", title:"Vehicle Breakdown", color:"#C05030",
    bg:"rgba(192,80,48,0.13)", border:"rgba(192,80,48,0.4)",
    gen:(rng,worth) => {
      const pct = 0.04 + rng() * 0.07;
      const cost = Math.max(80, Math.round(worth * pct));
      return { desc:`Engine failure on the road. Roadside repairs: $${cost.toLocaleString()} (${Math.round(pct*100)}% of net worth).`, delta:-cost, condHit:20 };
    }
  },
  {
    id:"theft", icon:"🚨", title:"Cargo Theft", color:"#A03030",
    bg:"rgba(160,48,48,0.13)", border:"rgba(160,48,48,0.4)",
    gen:(rng,worth) => {
      const pct = 0.06 + rng() * 0.09;
      const loss = Math.max(80, Math.round(worth * pct));
      return { desc:`Thieves hit your convoy. Lost $${loss.toLocaleString()} in goods and cash (${Math.round(pct*100)}% of net worth).`, delta:-loss, condHit:0 };
    }
  },
  {
    id:"ambush", icon:"⚠️", title:"Road Ambush", color:"#882020",
    bg:"rgba(136,32,32,0.16)", border:"rgba(136,32,32,0.45)",
    gen:(rng,worth) => {
      const pct = 0.09 + rng() * 0.12;
      const loss = Math.max(120, Math.round(worth * pct));
      return { desc:`Armed ambush. You escaped but lost $${loss.toLocaleString()} (${Math.round(pct*100)}% net worth). Diversify your routes.`, delta:-loss, condHit:30 };
    }
  },
  {
    id:"border", icon:"🛂", title:"Border Delay", color:"#9060A0",
    bg:"rgba(144,96,160,0.13)", border:"rgba(144,96,160,0.4)",
    gen:(rng,worth) => {
      const pct = 0.02 + rng() * 0.04;
      const fee = Math.max(40, Math.round(worth * pct));
      return { desc:`Customs held your shipment. Bribes and fees: $${fee.toLocaleString()} (${Math.round(pct*100)}% of net worth).`, delta:-fee, condHit:0 };
    }
  },
  {
    id:"fuel", icon:"⛽", title:"Fuel Price Spike", color:"#B08030",
    bg:"rgba(176,128,48,0.13)", border:"rgba(176,128,48,0.4)",
    gen:(rng,worth) => {
      const pct = 0.02 + rng() * 0.03;
      const cost = Math.max(30, Math.round(worth * pct));
      return { desc:`Fuel price spike at the border. Surcharge: $${cost.toLocaleString()}.`, delta:-cost, condHit:0 };
    }
  },
  {
    id:"windfall", icon:"💨", title:"Lucky Find", color:"#5AAA70",
    bg:"rgba(90,170,112,0.13)", border:"rgba(90,170,112,0.4)",
    gen:(rng,worth) => {
      const pct = 0.03 + rng() * 0.05;
      const gain = Math.max(50, Math.round(worth * pct));
      return { desc:`Abandoned shipment at the port — you claimed it. Sold for $${gain.toLocaleString()}.`, delta:gain, condHit:0 };
    }
  },
  {
    id:"festival", icon:"🎉", title:"Festival Surge", color:"#6AAA50",
    bg:"rgba(106,170,80,0.13)", border:"rgba(106,170,80,0.4)",
    gen:(rng,worth) => {
      const pct = 0.03 + rng() * 0.04;
      const gain = Math.max(45, Math.round(worth * pct));
      return { desc:`Regional festival buying frenzy — surplus sold for an extra $${gain.toLocaleString()}.`, delta:gain, condHit:0 };
    }
  },
  {
    id:"tip", icon:"🗣️", title:"Merchant's Tip", color:"#C9A030",
    bg:"rgba(201,160,48,0.13)", border:"rgba(201,160,48,0.4)",
    gen:(rng) => {
      const c = CITIES[Math.floor(rng() * CITIES.length)];
      const g = GOODS[Math.floor(rng() * GOODS.length)];
      return { desc:`A trader tips you: "${g.name} is surging in ${c.name} this turn."`, delta:0, condHit:0 };
    }
  },
];

const BASE_EVENT_CHANCE = 0.33;
const fmt = (n) => Math.round(n).toLocaleString();

// ── Component ─────────────────────────────────────────────────────────────────
export default function AfricanRoutes() {
  const basePrices = useMemo(() => makeBasePrices(todaySeed()), []);

  const [phase,     setPhase]     = useState("intro");
  const [playerName,setName]      = useState("");
  const [mode,      setMode]      = useState(null);
  const [turn,      setTurn]      = useState(0);
  const [city,      setCity]      = useState("lagos");
  const [cash,      setCash]      = useState(START_CASH);
  const [inv,       setInv]       = useState({});
  const [fleet,     setFleet]     = useState(["bicycle"]);
  const [cond,      setCond]      = useState(100);
  const [log,       setLog]       = useState([]);
  const [tab,       setTab]       = useState("market");
  const [qty,       setQty]       = useState({});
  const [evModal,   setEvModal]   = useState(null);
  const [pending,   setPending]   = useState(null);
  const [board,     setBoard]     = useState([]);
  const [result,    setResult]    = useState(null);
  const prevRef                   = useRef(null);

  const prices = useMemo(() => calcPrices(basePrices, turn),  [basePrices, turn]);
  const shocks = useMemo(() => calcShocks(turn),               [turn]);

  const effP = (cid, gid) => {
    const shock = shocks[cid]?.[gid] || 1;
    return Math.max(8, Math.round(prices[cid][gid] * shock));
  };

  const totalSlots     = fleet.reduce((s, vid) => s + (VEHICLES.find(v=>v.id===vid)?.slots||0), 0);
  const effectiveSlots = cond < 25 ? Math.floor(totalSlots * 0.5) : cond < 50 ? Math.floor(totalSlots * 0.75) : totalSlots;
  const units          = Object.values(inv).reduce((a,b)=>a+b, 0);
  const invVal         = GOODS.reduce((s,g)=>s+(inv[g.id]||0)*effP(city,g.id), 0);
  const worth          = Math.round(cash + invVal);
  const travelCost     = BASE_TRAVEL + FLEET_SURCHARGE * Math.max(0, fleet.length - 1);
  const maxTurns       = mode?.turns || 8;
  const turnsLeft      = maxTurns - turn;
  const isInfinite     = mode?.turns === 999;
  const isCrisis       = mode?.id === "crisis";
  const fleetRiskMult  = fleet.reduce((s,vid)=>{
    const v=VEHICLES.find(x=>x.id===vid); return s+(v?.riskMod||1);
  }, 0) / fleet.length * (1 + (fleet.length-1) * 0.12);

  const avgP = useMemo(() => {
    const a = {};
    GOODS.forEach(g => { a[g.id] = CITIES.reduce((s,c)=>s+effP(c.id,g.id),0)/CITIES.length; });
    return a;
  }, [prices, shocks]);

  const badge = (gid, cid) => {
    const p = effP(cid, gid), avg = avgP[gid];
    if (p < avg * 0.88) return { label:"BUY LOW",   bg:"rgba(80,180,120,0.18)",  color:"#6DCA96" };
    if (p > avg * 1.12) return { label:"SELL HIGH", bg:"rgba(212,129,58,0.18)",  color:"#E09050" };
    return               { label:"FAIR",      bg:"rgba(255,255,255,0.06)", color:"#6A5A4A" };
  };

  const shockLabel = (cid, gid) => {
    const s = shocks[cid]?.[gid];
    if (!s) return null;
    if (s >= 1.2)  return { txt:`🔥 +${Math.round((s-1)*100)}%`, color:"#E07040" };
    if (s <= 0.82) return { txt:`📉 ${Math.round((s-1)*100)}%`,  color:"#8080C0" };
    return null;
  };

  const trend = (cid, gid) => {
    const prev = prevRef.current?.[cid]?.[gid];
    if (!prev) return "";
    const diff = effP(cid, gid) - prev;
    if (Math.abs(diff/prev) < 0.03) return "";
    return diff > 0 ? " ▲" : " ▼";
  };

  const addLog = (msg) => setLog(l => [msg, ...l].slice(0, 50));

  const getQ = (gid) => Math.max(1, parseInt(qty[gid])||1);
  const adjQ = (gid,d) => setQty(q=>({...q,[gid]:Math.max(1,(parseInt(q[gid])||1)+d)}));

  const buy = (gid) => {
    const q=getQ(gid), p=effP(city,gid);
    if (p*q>cash || units+q>effectiveSlots) return;
    setCash(c=>c-p*q);
    setInv(i=>({...i,[gid]:(i[gid]||0)+q}));
    addLog(`🟢 Bought ${q}× ${GOODS.find(x=>x.id===gid).name} @ $${p}`);
  };

  const sell = (gid) => {
    const q=getQ(gid), p=effP(city,gid);
    if ((inv[gid]||0)<q) return;
    setCash(c=>c+p*q);
    setInv(i=>({...i,[gid]:i[gid]-q}));
    addLog(`🟠 Sold ${q}× ${GOODS.find(x=>x.id===gid).name} @ $${p}`);
  };

  const buyVehicle = (vid) => {
    const v=VEHICLES.find(x=>x.id===vid);
    if (!v||cash<v.cost||fleet.length>=MAX_FLEET) return;
    setCash(c=>c-v.cost);
    setFleet(f=>[...f,vid]);
    addLog(`🚗 Added ${v.label} to fleet (${fleet.length+1} vehicles, $${travelCost+FLEET_SURCHARGE}/trip now)`);
  };

  const repairFleet = (full) => {
    const pct  = full ? 0.08 : 0.04;
    const cost = Math.max(50, Math.round(worth * pct));
    if (cash < cost) return;
    setCash(c=>c-cost);
    setCond(full ? 100 : Math.min(100, cond+45));
    addLog(`🔩 Fleet ${full?"fully":"partially"} repaired — paid $${fmt(cost)} (${Math.round(pct*100)}% net worth)`);
  };

  const finishGame = (finalCash, finalInv, finalCity, finalTurn) => {
    const fp = calcPrices(basePrices, finalTurn);
    let total = finalCash;
    GOODS.forEach(g => { total += (finalInv[g.id]||0)*(fp[finalCity][g.id]||0); });
    const score  = Math.round(total);
    const profit = score - START_CASH;
    setResult({ score, profit, turns:finalTurn });
    setBoard(b=>[...b,{name:playerName||"Trader",score,profit,mode:mode?.label}]
      .sort((a,z)=>z.score-a.score).slice(0,8));
    setPhase("end");
  };

  const initiateTravel = (toCity) => {
    if (toCity===city||cash<travelCost||(!isInfinite&&turnsLeft<=0)) return;
    // Snapshot for trend arrows
    const snap={};
    CITIES.forEach(c=>{snap[c.id]={};GOODS.forEach(g=>{snap[c.id][g.id]=effP(c.id,g.id);});});
    prevRef.current = snap;
    // Roll event
    const seed = todaySeed()*991 + turn*17 + CITIES.findIndex(c=>c.id===toCity)*11;
    const rng  = mulberry32(seed);
    const baseChance = (isCrisis ? BASE_EVENT_CHANCE*1.8 : BASE_EVENT_CHANCE) * fleetRiskMult;
    // Extra chance when condition is low
    const condPenalty = cond < 50 ? 0.15 : cond < 25 ? 0.30 : 0;
    if (rng() < baseChance + condPenalty) {
      const def  = EVENTS[Math.floor(rng() * EVENTS.length)];
      const data = def.gen(rng, worth);
      setPending(toCity);
      setEvModal({ def, data });
    } else {
      doTravel(toCity, null, turn, cash, inv, cond);
    }
  };

  const doTravel = (toCity, ev, curTurn, curCash, curInv, curCond) => {
    const newTurn = curTurn + 1;
    let   newCash = curCash - travelCost;
    let   newCond = curCond;
    if (ev) {
      newCash = Math.max(0, newCash + ev.data.delta);
      newCond = Math.max(0, newCond - (ev.data.condHit||0));
    }
    // Natural condition drain
    const avgDrain = fleet.reduce((s,vid)=>{
      const v=VEHICLES.find(x=>x.id===vid); return s+(v?.drain||5);
    }, 0) / fleet.length;
    newCond = Math.max(0, newCond - avgDrain - Math.random()*2);

    const cObj = CITIES.find(x=>x.id===toCity);
    setLog(l=>[
      ev ? `${ev.def.icon} ${ev.def.title}: ${ev.data.desc}` : null,
      `✈️  ${cObj.name} · turn ${newTurn} · fleet ${Math.round(newCond)}%`,
      ...l
    ].filter(Boolean).slice(0,50));

    setCash(newCash); setCity(toCity); setTurn(newTurn);
    setCond(newCond); setTab("market");
    setEvModal(null); setPending(null);

    if (!isInfinite && newTurn >= maxTurns) {
      finishGame(newCash, curInv, toCity, newTurn);
    }
  };

  const dismissEvent = () => {
    if (pending && evModal) doTravel(pending, evModal, turn, cash, inv, cond);
    else { setEvModal(null); setPending(null); }
  };

  const resetGame = () => {
    setPhase("intro"); setCash(START_CASH); setCity("lagos");
    setInv({}); setTurn(0); setLog([]); setResult(null);
    setTab("market"); setQty({}); setFleet(["bicycle"]);
    setCond(100); setEvModal(null); setMode(null);
  };

  const cityObj = CITIES.find(c=>c.id===city);

  // ── STYLES ────────────────────────────────────────────────────────────────
  const bg      = "#0F0804";
  const bgCard  = "rgba(255,255,255,0.025)";
  const border  = "rgba(255,255,255,0.07)";
  const gold    = "#D4813A";
  const goldDim = "#7A4820";
  const text    = "#F5EDD8";
  const muted   = "#B09060";
  const dim     = "#4A3018";
  const green   = "#6DCF96";
  const red     = "#E06050";
  const serif   = "'Palatino Linotype', Palatino, Georgia, serif";

  const btn = (active, disabled, danger) => ({
    background: disabled ? bgCard : danger ? "rgba(192,80,48,0.12)" : active ? `rgba(212,129,58,0.15)` : bgCard,
    border: `1px solid ${disabled ? border : danger ? "rgba(192,80,48,0.4)" : active ? "rgba(212,129,58,0.4)" : border}`,
    borderRadius:8, color: disabled ? dim : danger ? "#C05030" : active ? gold : muted,
    cursor: disabled ? "not-allowed" : "pointer",
    fontSize:12, fontFamily:serif, transition:"all 0.15s",
  });

  // ── INTRO ─────────────────────────────────────────────────────────────────
  if (phase==="intro") return (
    <div style={{minHeight:"100vh",background:`radial-gradient(ellipse at top,#2A1508 0%,${bg} 70%)`,
      display:"flex",alignItems:"center",justifyContent:"center",
      fontFamily:serif,color:text,padding:20}}>
      <div style={{maxWidth:460,width:"100%"}}>
        <div style={{textAlign:"center",marginBottom:28}}>
          <div style={{fontSize:60,lineHeight:1,marginBottom:8}}>🌍</div>
          <div style={{fontSize:10,letterSpacing:5,color:goldDim,textTransform:"uppercase",marginBottom:4}}>
            Africa Thryves
          </div>
          <h1 style={{margin:0,fontSize:38,fontWeight:"normal",
            background:"linear-gradient(135deg,#E09050,#C9A030)",
            WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>
            African Routes
          </h1>
          <p style={{margin:"4px 0 0",color:goldDim,fontStyle:"italic",fontSize:14}}>
            A Daily Trading Challenge — prices shift every turn
          </p>
        </div>

        <div style={{marginBottom:18}}>
          <div style={{fontSize:10,letterSpacing:3,color:goldDim,textTransform:"uppercase",marginBottom:10}}>
            Choose Your Journey
          </div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
            {MODES.map(m=>(
              <button key={m.id} onClick={()=>setMode(m)} style={{
                background:mode?.id===m.id?"rgba(212,129,58,0.18)":bgCard,
                border:`1px solid ${mode?.id===m.id?"rgba(212,129,58,0.5)":border}`,
                borderRadius:10,padding:"12px 14px",cursor:"pointer",
                textAlign:"left",fontFamily:serif,transition:"all 0.15s"}}>
                <div style={{fontSize:18,marginBottom:4}}>{m.icon}</div>
                <div style={{fontSize:13,color:mode?.id===m.id?gold:muted,marginBottom:3}}>{m.label}</div>
                <div style={{fontSize:11,color:dim,lineHeight:1.4}}>{m.desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div style={{background:bgCard,border:`1px solid ${border}`,borderRadius:12,
          padding:"14px 18px",marginBottom:16}}>
          {[
            ["💰",`Start: $${START_CASH.toLocaleString()} in Lagos`],
            ["✈️", `Flights: $${BASE_TRAVEL} base + $${FLEET_SURCHARGE} per extra vehicle`],
            ["📈","Prices shift ±15% every turn + market shocks"],
            ["🎲","Events cost 2–20% of your net worth — not flat fees"],
            ["🚛",`Fleet: start with a bicycle, build up to ${MAX_FLEET} vehicles`],
            ["⚙️", "Fleet condition degrades — repair before it cripples you"],
          ].map(([icon,txt])=>(
            <div key={txt} style={{display:"flex",gap:10,marginBottom:7,fontSize:13,color:muted}}>
              <span>{icon}</span><span>{txt}</span>
            </div>
          ))}
        </div>

        <input value={playerName} onChange={e=>setName(e.target.value)}
          onKeyDown={e=>e.key==="Enter"&&playerName.trim()&&mode&&setPhase("playing")}
          placeholder="Your trader name..."
          style={{width:"100%",padding:"12px 16px",boxSizing:"border-box",
            background:"rgba(255,255,255,0.05)",
            border:`1px solid rgba(212,129,58,0.3)`,borderRadius:10,
            color:text,fontSize:15,fontFamily:serif,outline:"none",marginBottom:10}}/>
        <button onClick={()=>playerName.trim()&&mode&&setPhase("playing")}
          disabled={!playerName.trim()||!mode} style={{
            width:"100%",padding:14,border:"none",borderRadius:10,
            background:playerName.trim()&&mode?"linear-gradient(135deg,#C97030,#9A4018)":"rgba(255,255,255,0.04)",
            color:playerName.trim()&&mode?text:"#3A2010",
            fontSize:16,fontFamily:serif,cursor:playerName.trim()&&mode?"pointer":"not-allowed",transition:"all 0.2s"}}>
          Begin Trading →
        </button>
      </div>
    </div>
  );

  // ── END ───────────────────────────────────────────────────────────────────
  if (phase==="end"&&result) {
    const {score,profit,turns:t} = result;
    const pct   = Math.round((profit/START_CASH)*100);
    const emoji = profit>800?"🏆":profit>300?"📈":profit>0?"🙂":"📉";
    const grade = profit>1200?"Master Trader":profit>600?"Seasoned Merchant":profit>0?"Promising Apprentice":"Humble Beginner";
    return (
      <div style={{minHeight:"100vh",background:`radial-gradient(ellipse at top,#2A1508 0%,${bg} 70%)`,
        fontFamily:serif,color:text,padding:24,
        display:"flex",alignItems:"center",justifyContent:"center"}}>
        <div style={{maxWidth:440,width:"100%"}}>
          <div style={{textAlign:"center",marginBottom:24}}>
            <div style={{fontSize:52}}>{emoji}</div>
            <h2 style={{margin:"8px 0 2px",fontSize:26,fontWeight:"normal",color:gold}}>Day Complete</h2>
            <p style={{margin:0,color:goldDim,fontStyle:"italic"}}>{grade} · {mode?.label}</p>
          </div>
          <div style={{background:profit>0?"rgba(80,160,110,0.10)":"rgba(180,60,50,0.10)",
            border:`1px solid ${profit>0?"rgba(80,160,110,0.35)":"rgba(180,60,50,0.35)"}`,
            borderRadius:14,padding:24,textAlign:"center",marginBottom:16}}>
            <div style={{fontSize:10,letterSpacing:3,color:goldDim,textTransform:"uppercase",marginBottom:6}}>Final Net Worth</div>
            <div style={{fontSize:46,color:profit>0?green:red,lineHeight:1,marginBottom:4}}>${fmt(score)}</div>
            <div style={{fontSize:17,color:profit>0?green:red}}>
              {profit>=0?"+":"-"}${fmt(Math.abs(profit))} ({profit>=0?"+":""}{pct}%)
            </div>
            <div style={{fontSize:12,color:dim,marginTop:8}}>
              {t} turn{t!==1?"s":""} · {VEHICLES.find(v=>v.id===fleet[fleet.length-1])?.label}
            </div>
          </div>

          {board.length>0&&(
            <div style={{background:bgCard,border:`1px solid ${border}`,
              borderRadius:12,padding:18,marginBottom:16}}>
              <div style={{fontSize:10,letterSpacing:3,color:goldDim,textTransform:"uppercase",marginBottom:12}}>Leaderboard</div>
              {board.map((e,i)=>{
                const medals=["🥇","🥈","🥉"];
                const isMe=e.name===playerName&&e.score===score;
                return (
                  <div key={i} style={{display:"flex",justifyContent:"space-between",
                    padding:"5px 0",borderBottom:i<board.length-1?`1px solid ${border}`:"none"}}>
                    <div style={{display:"flex",gap:8,alignItems:"center"}}>
                      <span style={{width:20}}>{medals[i]||`${i+1}.`}</span>
                      <span style={{fontSize:13,color:isMe?gold:muted}}>{e.name}</span>
                      <span style={{fontSize:10,color:dim}}>{e.mode}</span>
                    </div>
                    <span style={{fontSize:13,color:text,fontWeight:"bold"}}>${fmt(e.score)}</span>
                  </div>
                );
              })}
            </div>
          )}
          <button onClick={resetGame} style={{width:"100%",padding:14,
            background:"rgba(212,129,58,0.10)",border:`1px solid rgba(212,129,58,0.3)`,
            borderRadius:10,color:gold,fontSize:14,fontFamily:serif,cursor:"pointer"}}>
            Play Again
          </button>
        </div>
      </div>
    );
  }

  // ── MAIN GAME ─────────────────────────────────────────────────────────────
  const condColor = cond>60?green:cond>30?"#C9A030":red;

  return (
    <div style={{minHeight:"100vh",background:bg,fontFamily:serif,color:text}}>

      {/* Event Modal */}
      {evModal&&(
        <div style={{position:"fixed",inset:0,zIndex:100,
          background:"rgba(0,0,0,0.78)",display:"flex",
          alignItems:"center",justifyContent:"center",padding:20}}>
          <div style={{background:"#1A0C05",border:`1px solid ${evModal.def.border}`,
            borderRadius:16,padding:"28px 24px",maxWidth:360,width:"100%",
            boxShadow:`0 0 48px ${evModal.def.bg}`}}>
            <div style={{fontSize:44,textAlign:"center",marginBottom:10}}>{evModal.def.icon}</div>
            <div style={{textAlign:"center",marginBottom:14}}>
              <div style={{fontSize:10,letterSpacing:3,color:evModal.def.color,
                textTransform:"uppercase",marginBottom:4}}>Event</div>
              <div style={{fontSize:20,color:text,marginBottom:8}}>{evModal.def.title}</div>
              <div style={{fontSize:14,color:muted,lineHeight:1.6}}>{evModal.data.desc}</div>
            </div>
            {evModal.data.delta!==0&&(
              <div style={{textAlign:"center",fontSize:24,marginBottom:18,
                color:evModal.data.delta>0?green:red}}>
                {evModal.data.delta>0?"+":"-"}${fmt(Math.abs(evModal.data.delta))}
              </div>
            )}
            <button onClick={dismissEvent} style={{width:"100%",padding:12,
              background:evModal.def.bg,border:`1px solid ${evModal.def.border}`,
              borderRadius:8,color:evModal.def.color,fontSize:14,fontFamily:serif,cursor:"pointer"}}>
              Continue → {CITIES.find(c=>c.id===pending)?.name}
            </button>
          </div>
        </div>
      )}

      {/* Header */}
      <div style={{background:"linear-gradient(180deg,#2A1508 0%,#1A0C05 100%)",
        borderBottom:"1px solid rgba(212,129,58,0.2)",padding:"12px 18px 10px",
        position:"sticky",top:0,zIndex:10}}>
        <div style={{maxWidth:600,margin:"0 auto"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
            <div>
              <div style={{fontSize:9,letterSpacing:3,color:goldDim,textTransform:"uppercase"}}>
                {mode?.icon} {mode?.label}
              </div>
              <div style={{fontSize:20,color:gold,marginTop:1}}>
                {cityObj?.flag} {cityObj?.name}
              </div>
            </div>
            <div style={{textAlign:"right"}}>
              <div style={{fontSize:9,letterSpacing:2,color:goldDim,textTransform:"uppercase"}}>Net Worth</div>
              <div style={{fontSize:22,fontWeight:"bold",marginTop:1,
                color:worth>START_CASH?green:worth<START_CASH?red:text}}>
                ${fmt(worth)}
              </div>
            </div>
          </div>

          <div style={{display:"flex",gap:14,marginTop:8,flexWrap:"wrap",fontSize:12,alignItems:"center"}}>
            <span style={{color:muted}}>💵 ${fmt(cash)}</span>
            <span style={{color:units>=effectiveSlots?red:muted}}>
              📦 {units}/{effectiveSlots}
              {effectiveSlots<totalSlots&&<span style={{color:red}}> ({totalSlots} if repaired)</span>}
            </span>
            <span style={{color:muted}}>✈️ ${travelCost}/trip</span>
            <span style={{color:condColor}}>⚙️ {Math.round(cond)}%</span>
            <span style={{color:muted}}>🚗 {fleet.length}v</span>
            <span style={{color:muted}}>🔄 Turn {turn}</span>
            {!isInfinite&&<span style={{color:turnsLeft<=2?red:muted}}>🎯 {turnsLeft} left</span>}
            {isCrisis&&<span style={{color:"#C05030",fontSize:10,letterSpacing:1}}>🔥 CRISIS</span>}
          </div>

          <div style={{marginTop:8,display:"flex",gap:6}}>
            {!isInfinite&&(
              <div style={{flex:3,height:3,background:"rgba(255,255,255,0.05)",borderRadius:2,overflow:"hidden"}}>
                <div style={{height:"100%",width:`${(turnsLeft/maxTurns)*100}%`,
                  background:turnsLeft<=2?red:`linear-gradient(90deg,#C97030,#E09050)`,
                  transition:"width 0.4s"}}/>
              </div>
            )}
            <div style={{flex:2,height:3,background:"rgba(255,255,255,0.05)",borderRadius:2,overflow:"hidden"}}>
              <div style={{height:"100%",width:`${cond}%`,
                background:condColor,transition:"width 0.4s"}}/>
            </div>
          </div>
          <div style={{display:"flex",gap:6,marginTop:3,fontSize:9,color:dim}}>
            {!isInfinite&&<span style={{flex:3}}>turns</span>}
            <span style={{flex:2}}>fleet condition</span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{background:"#140A04",borderBottom:`1px solid ${border}`,padding:"0 18px"}}>
        <div style={{maxWidth:600,margin:"0 auto",display:"flex",alignItems:"center"}}>
          {[["market","🏪 Market"],["travel","✈️ Travel"],["fleet","🚛 Fleet"],["log","📋 Log"]].map(([t,label])=>(
            <button key={t} onClick={()=>setTab(t)} style={{
              padding:"9px 12px",background:"none",border:"none",
              borderBottom:tab===t?"2px solid #D4813A":"2px solid transparent",
              color:tab===t?gold:dim,cursor:"pointer",fontSize:12,
              fontFamily:serif,marginBottom:-1,transition:"color 0.15s"}}>
              {label}
            </button>
          ))}
          <div style={{flex:1}}/>
          <button onClick={()=>finishGame(cash,inv,city,turn)} style={{
            padding:"5px 10px",background:"none",border:`1px solid ${border}`,
            borderRadius:6,color:dim,cursor:"pointer",fontSize:10,fontFamily:serif,
            letterSpacing:1,margin:"5px 0"}}>
            END DAY
          </button>
        </div>
      </div>

      {/* Content */}
      <div style={{maxWidth:600,margin:"0 auto",padding:"16px 18px 48px"}}>

        {/* ─── MARKET ─── */}
        {tab==="market"&&(
          <div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
              <div style={{fontSize:10,letterSpacing:3,color:goldDim,textTransform:"uppercase"}}>
                {cityObj?.name} — Turn {turn}
              </div>
              <div style={{fontSize:11,color:dim,fontStyle:"italic"}}>Prices shift each turn + shocks apply</div>
            </div>

            {/* Premium banner if shocks in current city */}
            {shocks[city]&&Object.keys(shocks[city]).length>0&&(
              <div style={{background:"rgba(212,129,58,0.08)",border:`1px solid rgba(212,129,58,0.25)`,
                borderRadius:10,padding:"8px 14px",marginBottom:12,fontSize:12,color:gold}}>
                ⚡ Market shock active — check prices carefully this turn
              </div>
            )}

            {GOODS.map(good=>{
              const p      = effP(city,good.id);
              const owned  = inv[good.id]||0;
              const bd     = badge(good.id,city);
              const sl     = shockLabel(city,good.id);
              const tr     = trend(city,good.id);
              const q      = getQ(good.id);
              const canBuy = p*q<=cash && units+q<=effectiveSlots;
              const canSell= owned>=q;
              return (
                <div key={good.id} style={{background:bgCard,border:`1px solid ${border}`,
                  borderRadius:12,padding:"13px 15px",marginBottom:8}}>
                  <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:11}}>
                    <span style={{fontSize:24}}>{good.icon}</span>
                    <div style={{flex:1}}>
                      <div style={{display:"flex",alignItems:"center",gap:8}}>
                        <span style={{fontSize:15,color:text}}>{good.name}</span>
                        {good.premium&&<span style={{fontSize:9,color:gold,letterSpacing:1,
                          background:"rgba(212,129,58,0.12)",borderRadius:4,padding:"1px 5px"}}>PREMIUM</span>}
                      </div>
                      {owned>0&&<div style={{fontSize:11,color:"#7A9060",marginTop:2}}>
                        Holding: {owned} · worth ${fmt(owned*p)}
                      </div>}
                    </div>
                    <div style={{textAlign:"right"}}>
                      <div style={{fontSize:20,fontWeight:"bold",color:text}}>
                        ${p}
                        <span style={{fontSize:12,color:tr==="▲"?green:red,marginLeft:4}}>{tr}</span>
                      </div>
                      <div style={{display:"flex",gap:4,justifyContent:"flex-end",marginTop:3,flexWrap:"wrap"}}>
                        <span style={{fontSize:9,color:bd.color,background:bd.bg,
                          borderRadius:4,padding:"2px 6px",letterSpacing:1.5}}>{bd.label}</span>
                        {sl&&<span style={{fontSize:9,color:sl.color,letterSpacing:1}}>{sl.txt}</span>}
                      </div>
                    </div>
                  </div>
                  <div style={{display:"flex",gap:7,alignItems:"center"}}>
                    <div style={{display:"flex",alignItems:"center",gap:2,
                      background:"rgba(0,0,0,0.4)",borderRadius:8,
                      padding:"3px 8px",border:`1px solid ${border}`}}>
                      <button onClick={()=>adjQ(good.id,-1)} style={{background:"none",border:"none",
                        color:gold,cursor:"pointer",fontSize:18,padding:"0 2px",lineHeight:1}}>−</button>
                      <span style={{color:text,fontSize:13,minWidth:22,textAlign:"center"}}>{q}</span>
                      <button onClick={()=>adjQ(good.id,1)} style={{background:"none",border:"none",
                        color:gold,cursor:"pointer",fontSize:18,padding:"0 2px",lineHeight:1}}>+</button>
                    </div>
                    <button onClick={()=>buy(good.id)} disabled={!canBuy} style={{
                      ...btn(true,!canBuy,false),flex:1,padding:"8px 4px"}}>
                      BUY · ${fmt(p*q)}
                    </button>
                    <button onClick={()=>sell(good.id)} disabled={!canSell} style={{
                      ...btn(canSell,!canSell,false),flex:1,padding:"8px 4px"}}>
                      SELL · ${fmt(p*q)}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* ─── TRAVEL ─── */}
        {tab==="travel"&&(
          <div>
            <div style={{fontSize:10,letterSpacing:3,color:goldDim,textTransform:"uppercase",marginBottom:4}}>
              Choose Destination
            </div>
            <div style={{fontSize:12,color:dim,fontStyle:"italic",marginBottom:14}}>
              ${travelCost}/flight · 1 turn · event chance {Math.round(Math.min(99,(isCrisis?BASE_EVENT_CHANCE*1.8:BASE_EVENT_CHANCE)*fleetRiskMult*100))}%
            </div>

            {/* Comparison table */}
            <div style={{background:bgCard,border:`1px solid ${border}`,borderRadius:12,
              padding:"12px 14px",marginBottom:16,overflowX:"auto"}}>
              <div style={{fontSize:10,color:goldDim,letterSpacing:2,textTransform:"uppercase",marginBottom:10}}>
                All-City Price Comparison — Turn {turn} (shocks included)
              </div>
              <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                <thead>
                  <tr>
                    <td style={{paddingRight:10,paddingBottom:6,color:dim}}>Good</td>
                    {CITIES.map(c=>(
                      <td key={c.id} style={{textAlign:"center",paddingBottom:6,paddingLeft:4,
                        color:c.id===city?gold:dim,fontWeight:c.id===city?"bold":"normal"}}>
                        {c.flag}
                      </td>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {GOODS.map(good=>(
                    <tr key={good.id}>
                      <td style={{paddingRight:10,padding:"4px 10px 4px 0",color:muted,whiteSpace:"nowrap"}}>
                        {good.icon} {good.name}
                      </td>
                      {CITIES.map(c=>{
                        const p   = effP(c.id,good.id);
                        const bd  = badge(good.id,c.id);
                        const sl  = shockLabel(c.id,good.id);
                        return (
                          <td key={c.id} style={{textAlign:"center",padding:"4px",
                            color:bd.label==="BUY LOW"?green:bd.label==="SELL HIGH"?"#E09050":dim,
                            fontWeight:bd.label!=="FAIR"?"bold":"normal",
                            background:c.id===city?"rgba(212,129,58,0.07)":"transparent"}}>
                            ${p}{sl?<span style={{fontSize:9}}>{sl.txt.includes("🔥")?"🔥":"📉"}</span>:null}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{marginTop:8,fontSize:10,color:"#3A2810",display:"flex",gap:16}}>
                <span style={{color:green}}>● BUY LOW</span>
                <span style={{color:"#E09050"}}>● SELL HIGH</span>
                <span style={{color:"#E07040"}}>🔥 SURGE</span>
                <span style={{color:"#8080C0"}}>📉 CRASH</span>
              </div>
            </div>

            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
              {CITIES.map(c=>{
                const isCur = c.id===city;
                const canGo = !isCur&&cash>=travelCost&&(isInfinite||turnsLeft>0);
                return (
                  <button key={c.id} onClick={()=>initiateTravel(c.id)} disabled={!canGo} style={{
                    background:isCur?"rgba(212,129,58,0.12)":canGo?bgCard:"rgba(255,255,255,0.01)",
                    border:`1px solid ${isCur?"rgba(212,129,58,0.4)":canGo?border:"rgba(255,255,255,0.03)"}`,
                    borderRadius:12,padding:"14px 12px",
                    cursor:canGo?"pointer":"default",textAlign:"left",fontFamily:serif,transition:"all 0.15s"}}>
                    <div style={{fontSize:22,marginBottom:5}}>{c.flag}</div>
                    <div style={{fontSize:14,color:isCur?gold:canGo?text:"#3A2010"}}>{c.name}</div>
                    <div style={{fontSize:11,color:dim,marginTop:2}}>{c.country}</div>
                    {isCur&&<div style={{fontSize:9,color:gold,marginTop:5,letterSpacing:2}}>● YOU ARE HERE</div>}
                    {!isCur&&canGo&&(
                      <div style={{fontSize:10,color:"#4A4030",marginTop:5}}>
                        −${travelCost} · 1 turn
                        {shocks[c.id]&&Object.keys(shocks[c.id]).length>0&&
                          <span style={{color:"#E07040"}}> · ⚡ shock</span>}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ─── FLEET ─── */}
        {tab==="fleet"&&(
          <div>
            {/* Current fleet */}
            <div style={{marginBottom:20}}>
              <div style={{fontSize:10,letterSpacing:3,color:goldDim,textTransform:"uppercase",marginBottom:4}}>
                Your Fleet · {fleet.length}/{MAX_FLEET} vehicles · {totalSlots} slots
              </div>
              <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:10}}>
                {fleet.map((vid,i)=>{
                  const v=VEHICLES.find(x=>x.id===vid);
                  return (
                    <div key={i} style={{background:bgCard,border:`1px solid ${border}`,
                      borderRadius:10,padding:"10px 14px",textAlign:"center",minWidth:80}}>
                      <div style={{fontSize:24}}>{v?.icon}</div>
                      <div style={{fontSize:11,color:muted,marginTop:3}}>{v?.label}</div>
                      <div style={{fontSize:10,color:dim}}>{v?.slots} slots</div>
                    </div>
                  );
                })}
              </div>

              {/* Condition */}
              <div style={{background:bgCard,border:`1px solid ${border}`,borderRadius:12,padding:"14px 16px"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                  <div>
                    <div style={{fontSize:13,color:text}}>Fleet Condition</div>
                    <div style={{fontSize:11,color:dim,marginTop:2}}>
                      {cond>60?"Running well":cond>30?"Showing wear — consider repairs":"⚠️ Critical — slots reduced, high breakdown risk"}
                    </div>
                  </div>
                  <div style={{fontSize:22,color:condColor,fontWeight:"bold"}}>{Math.round(cond)}%</div>
                </div>
                <div style={{height:8,background:"rgba(255,255,255,0.06)",borderRadius:4,overflow:"hidden",marginBottom:14}}>
                  <div style={{height:"100%",width:`${cond}%`,background:condColor,transition:"width 0.4s"}}/>
                </div>
                <div style={{display:"flex",gap:8}}>
                  <button onClick={()=>repairFleet(false)} disabled={cash<Math.round(worth*0.04)} style={{
                    ...btn(true,cash<Math.round(worth*0.04),false),flex:1,padding:"9px 6px"}}>
                    Partial Repair<br/>
                    <span style={{fontSize:11}}>${fmt(Math.round(worth*0.04))} (4% NW) → +45%</span>
                  </button>
                  <button onClick={()=>repairFleet(true)} disabled={cash<Math.round(worth*0.08)} style={{
                    ...btn(true,cash<Math.round(worth*0.08),false),flex:1,padding:"9px 6px"}}>
                    Full Repair<br/>
                    <span style={{fontSize:11}}>${fmt(Math.round(worth*0.08))} (8% NW) → 100%</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Buy vehicles */}
            <div>
              <div style={{fontSize:10,letterSpacing:3,color:goldDim,textTransform:"uppercase",marginBottom:4}}>
                Add to Fleet {fleet.length>=MAX_FLEET&&<span style={{color:dim}}>(fleet full)</span>}
              </div>
              <div style={{fontSize:12,color:dim,fontStyle:"italic",marginBottom:12}}>
                More vehicles = more cargo but higher event risk &amp; travel cost
              </div>
              {VEHICLES.map(v=>{
                const owned   = fleet.filter(x=>x===v.id).length;
                const canBuy  = fleet.length<MAX_FLEET&&cash>=v.cost&&v.cost>0;
                return (
                  <div key={v.id} style={{background:bgCard,border:`1px solid ${border}`,
                    borderRadius:12,padding:"14px 16px",marginBottom:8,
                    display:"flex",alignItems:"center",gap:14}}>
                    <div style={{fontSize:28}}>{v.icon}</div>
                    <div style={{flex:1}}>
                      <div style={{fontSize:15,color:text}}>{v.label}</div>
                      <div style={{fontSize:12,color:dim,marginTop:2}}>
                        {v.slots} slots · drain {v.drain}/trip · risk ×{v.riskMod}
                        {owned>0&&<span style={{color:"#7A9060"}}> · {owned} owned</span>}
                      </div>
                    </div>
                    <div style={{textAlign:"right"}}>
                      {v.cost===0?(
                        <div style={{fontSize:11,color:dim}}>Starter</div>
                      ):(
                        <button onClick={()=>buyVehicle(v.id)} disabled={!canBuy} style={{
                          ...btn(canBuy,!canBuy,false),padding:"8px 14px",fontSize:13}}>
                          ${v.cost.toLocaleString()}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Events reference */}
            <div style={{marginTop:24}}>
              <div style={{fontSize:10,letterSpacing:3,color:goldDim,textTransform:"uppercase",marginBottom:12}}>
                Road Events — All Scale to Your Net Worth
              </div>
              {EVENTS.map(ev=>(
                <div key={ev.id} style={{display:"flex",gap:12,padding:"7px 0",
                  borderBottom:`1px solid ${border}`,alignItems:"flex-start"}}>
                  <span style={{fontSize:18}}>{ev.icon}</span>
                  <div>
                    <div style={{fontSize:13,color:ev.color}}>{ev.title}</div>
                    <div style={{fontSize:11,color:dim,marginTop:1}}>
                      {ev.id==="breakdown"&&"4–10% net worth · damages condition"}
                      {ev.id==="theft"&&"6–15% net worth"}
                      {ev.id==="ambush"&&"9–21% net worth · damages condition · rare"}
                      {ev.id==="border"&&"2–6% net worth"}
                      {ev.id==="fuel"&&"2–5% net worth"}
                      {ev.id==="windfall"&&"+3–8% net worth"}
                      {ev.id==="festival"&&"+3–7% net worth"}
                      {ev.id==="tip"&&"Free intelligence — names a good city/good combo"}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ─── LOG ─── */}
        {tab==="log"&&(
          <div>
            <div style={{fontSize:10,letterSpacing:3,color:goldDim,textTransform:"uppercase",marginBottom:14}}>
              Trade Journal
            </div>
            {log.length===0?(
              <div style={{color:dim,fontStyle:"italic",fontSize:14,padding:"24px 0",textAlign:"center"}}>
                Your trades will appear here.
              </div>
            ):log.map((entry,i)=>(
              <div key={i} style={{padding:"8px 0",borderBottom:`1px solid rgba(255,255,255,0.03)`,
                fontSize:13,color:i===0?muted:dim}}>
                {entry}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
