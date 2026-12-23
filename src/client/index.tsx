import '../../public/normalize.css';
import type {LaunchSession} from './launch';
import "./styles.css";
import "./observatory.css";
import "./map-controls.css";
import "./weather-time.css";
import "./hourly.css";
import "./assistant.css";
import "./places.css";
import "./home.css";
import {cloudUpdateNote} from '../cloud-time';
import {stations,degreeText,type CityStation} from '../home-stations';
import type {Location as HomeLocation} from './nearby';
import {useHomeConditions} from './use-home-conditions';
import {StationCard,StationList,stationPageSize,useStationFeed} from './home-stations';
import {useCityBrief} from "./use-city-brief";
import { FiActivity, FiArrowUpRight, FiClock, FiCompass, FiSearch, FiLayers, FiPause, FiPlay, FiSliders, FiSun, FiX, FiTrendingUp, FiCloud, FiCloudLightning, FiCloudRain, FiWind, FiDroplet, FiGlobe, FiRotateCcw } from "react-icons/fi";

import React, { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import usePartySocket from "partysocket/react";
import type { LegacyRef } from "react";

import type { OutgoingMessage } from "../shared";
import type {GlobeMode} from './globe-quality';
import {useStarlink} from './use-starlink';
import type { SunLighting } from "./sun-lighting";
import {
  createGlobeThree,
  LIVE_CLOUDS_BUILD,
  type CloudMode,
  type IssSnapshot,
  type LatLngMarker,
} from "./globe-three";

const HomePlace=lazy(()=>import('./home-place'));
import {Exploration} from './exploration';
type MarketQuote = {
  symbol: string;
  yahoo: string;
  name: string;
  price: number | null;
  previousClose: number | null;
  change: number | null;
  changePct: number | null;
  currency: string;
  sparkline: number[];
  /** spot = RTH cash index; futures = after-hours ES/NQ etc. */
  kind?: "spot" | "futures";
  session?: "rth" | "futures";
};

type IssData = {
  latitude: number;
  longitude: number;
  altitude: number;
  velocity: number;
  visibility: string;
};

type WeatherData = {
  city: string;
  temperature: number;
  humidity: number;
  windSpeed: number;
  weatherCode: number;
  description: string;
};

type DashboardPayload = {
  updatedAt: string;
  iss: IssData | null;
  markets: MarketQuote[];
  weather: WeatherData | null;
  errors: string[];
};

type ClockZone = {
  id: string;
  label: string;
  city: string;
  timeZone: string;
};

type TlePayload = {
  name: string;
  line1: string;
  line2: string;
  fetchedAt: string;
};

type CloudMetaPayload = {
  ok: true;
  source: string;
  observedAt: string | null;
  publishedAt?: string | null;
  checkedAt: string;
  revision: string;
  texturePath: string;
  width: number;
  height: number;
  lagNote: string;
};

type InteractionMode = "rotate" | "drag";

const CLOCKS: ClockZone[] = [
  { id: "sg", label: "SGT", city: "新加坡", timeZone: "Asia/Singapore" },
  { id: "sh", label: "CST", city: "上海", timeZone: "Asia/Shanghai" },
  { id: "utc", label: "UTC", city: "协调世界时", timeZone: "UTC" },
];

function formatPrice(n: number | null, currency: string): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const digits = n >= 1000 ? 0 : n >= 100 ? 1 : 2;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency === "CNY" ? "CNY" : currency === "HKD" ? "HKD" : "USD",
      maximumFractionDigits: digits,
      minimumFractionDigits: digits,
    }).format(n);
  } catch {
    return n.toFixed(digits);
  }
}

function formatSigned(n: number | null, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}`;
}


/** Normalize ISS speed to km/s. Live TLE prop is already km/s (~7.66).
 *  WhereTheISS.at reports ~27575 as km/h → divide by 3600. */
function formatIssVelocityKms(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v > 100) return v / 3600; // km/h → km/s
  return v; // already km/s
}

function useNow(tickMs = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if(!tickMs)return;
    const id = window.setInterval(() => {if(!document.hidden)setNow(new Date());}, tickMs);
    return () => window.clearInterval(id);
  }, [tickMs]);
  return now;
}

function useDashboard(pollMs = 45_000) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if(!pollMs)return;
    let timer: number | undefined;

    async function load(isRefresh: boolean) {
      if (!isRefresh) setStatus((s) => (s === "ready" ? s : "loading"));
      try {
        const res = await fetch("/api/dashboard");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as DashboardPayload;
        if (cancelled) return;
        setData(json);
        setStatus("ready");
        setError(null);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        setStatus((s) => (s === "ready" ? "ready" : "error"));
      } finally {
        if (!cancelled) {
          timer = window.setTimeout(() => load(true), pollMs);
        }
      }
    }

    load(false);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [pollMs]);

  return { data, status, error };
}

function useIssTle(pollMs = 60 * 60 * 1000) {
  const [tle, setTle] = useState<[string, string] | null>(null);
  useEffect(() => {
    let cancelled = false;
    if(!pollMs)return;
    let timer: number | undefined;
    let failStreak = 0;

    async function load() {
      let ok = false;
      try {
        const res = await fetch("/api/iss-tle");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as TlePayload;
        if (cancelled) return;
        if (json.line1 && json.line2) {
          setTle([json.line1, json.line2]);
          ok = true;
          failStreak = 0;
        }
      } catch {
        /* keep last good TLE — never clear on failure */
        failStreak += 1;
      } finally {
        if (!cancelled) {
          // Fast retry when TLE missing/failing; hourly when healthy
          const delay = ok ? pollMs : Math.min(15_000 * Math.max(1, failStreak), 60_000);
          timer = window.setTimeout(load, delay);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [pollMs]);
  return tle;
}

function Sparkline({
  values,
  positive,
}: {
  values: number[];
  positive: boolean | null;
}) {
  const path = useMemo(() => {
    if (!values.length) return "";
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const w = 120;
    const h = 36;
    return values
      .map((v, i) => {
        const x = (i / Math.max(values.length - 1, 1)) * w;
        const y = h - ((v - min) / span) * (h - 4) - 2;
        return `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
      })
      .join(" ");
  }, [values]);

  const stroke =
    positive == null ? "#94a3b8" : positive ? "#34d399" : "#f87171";
  const fill =
    positive == null
      ? "rgba(148,163,184,0.12)"
      : positive
        ? "rgba(52,211,153,0.16)"
        : "rgba(248,113,113,0.16)";

  return (
    <svg className="sparkline" viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden>
      <path d={`${path} L120 36 L0 36 Z`} fill={fill} stroke="none" />
      <path d={path} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function AltitudeGauge({ altitudeKm }: { altitudeKm: number | null }) {
  const min = 350;
  const max = 450;
  const value = altitudeKm ?? 400;
  const t = Math.min(1, Math.max(0, (value - min) / (max - min)));
  const angle = -210 + t * 240;
  const rad = (angle * Math.PI) / 180;
  const cx = 50;
  const cy = 46;
  const r = 34;
  const x = cx + r * Math.cos(rad);
  const y = cy + r * Math.sin(rad);

  const start = polar(cx, cy, r, -210);
  const end = polar(cx, cy, r, 30);

  return (
    <svg className="gauge" viewBox="0 0 100 70" aria-hidden>
      <path
        d={`M ${start.x} ${start.y} A ${r} ${r} 0 1 1 ${end.x} ${end.y}`}
        className="gauge-track"
      />
      <path
        d={`M ${start.x} ${start.y} A ${r} ${r} 0 ${t > 0.75 ? 1 : 0} 1 ${x} ${y}`}
        className="gauge-value"
      />
      <circle cx={x} cy={y} r="3.5" className="gauge-knob" />
      <text x="50" y="45" textAnchor="middle" className="gauge-text">
        {altitudeKm != null ? altitudeKm.toFixed(0) : "—"}
      </text>
      <text x="50" y="57" textAnchor="middle" className="gauge-sub">
        km alt
      </text>
    </svg>
  );
}

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function SkeletonCard() {
  return (
    <div className="card skeleton-card">
      <div className="skel skel-title" />
      <div className="skel skel-line" />
      <div className="skel skel-line short" />
    </div>
  );
}

const dial = <svg className="orbit-dial" viewBox="0 0 600 600" fill="none" aria-hidden="true">
  <circle cx="300" cy="300" r="276" stroke="currentColor" strokeOpacity=".24"/>
  <circle cx="300" cy="300" r="281" stroke="currentColor" strokeWidth="5" strokeDasharray="1 8.81" opacity=".46"/>
  {Array.from({length:24},(_,i)=><path key={i} d="M300 13v10" stroke="currentColor" opacity={i%3?.5:1} transform={`rotate(${15*i} 300 300)`}/>)}
  <path d="M265 26a276 276 0 0 1 70 0M265 574a276 276 0 0 0 70 0" stroke="#7ee9e4" strokeWidth="1.5"/>
  <path d="M295 7h10l-5 8z" fill="#aafcf0"/>
</svg>;
const clocksWithFormat=CLOCKS.map(z=>({...z,
  clock:new Intl.DateTimeFormat("en-GB",{timeZone:z.timeZone,hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}),
  calendar:new Intl.DateTimeFormat("zh-CN",{timeZone:z.timeZone,month:"short",day:"numeric",weekday:"short"})
}));
function App({initial}:{initial:Promise<LaunchSession>}) {
  const settings=useRef<HTMLDialogElement>(null);
  const [quality,setQuality]=useState<GlobeMode>('auto');
  const [paused,setPaused]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
  const canvasRef = useRef<HTMLCanvasElement>();
  const [zoom, setZoom] = useState(1);
  const [counter, setCounter] = useState(0);
  const [showBrief,setShowBrief]=useCityBrief();
  const [rotationSpeed, setRotationSpeed] = useState(0.001);
  const rotationSpeedRef = useRef(rotationSpeed);
  useEffect(() => {
    rotationSpeedRef.current = paused?0:rotationSpeed;
  }, [rotationSpeed,paused]);

  const [cloudAmount, setCloudAmount] = useState(0.48);
  const cloudAmountRef = useRef(cloudAmount);
  useEffect(() => {
    cloudAmountRef.current = cloudAmount;
  }, [cloudAmount]);

  const [cloudMode, setCloudMode] = useState<CloudMode>("live");
  const [cloudStatus, setCloudStatus] = useState("");
  const [cloudMeta, setCloudMeta] = useState<CloudMetaPayload | null>(null);
  const [cloudWidth, setCloudWidth] = useState(()=>matchMedia("(max-width: 760px)").matches?2048:4096);
  const cloudLoadedRef = useRef(false);
  const globeApiRef = useRef<ReturnType<typeof createGlobeThree> | null>(null);

  const [interactionMode, setInteractionMode] = useState<InteractionMode>(() => {
    try {
      return sessionStorage.getItem("ionize-interaction") === "drag" ? "drag" : "rotate";
    } catch {
      return "rotate";
    }
  });
  const [globeUser, setGlobeUser] = useState<{email:string}|null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const exploring=interactionMode==='drag'&&!!globeUser;
  const exploringRef=useRef(exploring);exploringRef.current=exploring;
  const now = useNow(exploring?0:1000);
  const [station,setStation]=useState(stations[0]);
  const [stationStart,showStations]=useState(0);
  function highlight(city:CityStation){
    setStation(city);
    showStations(Math.floor(stations.indexOf(city)/stationPageSize)*stationPageSize);
  }
  const [display,setDisplay]=useState<'weather'|'markets'>('weather');
  const [selected,selectPlace]=useState<{lat:number;lon:number;name?:string;id?:number}>();
  const [article,openArticle]=useState<HomeLocation|'search'>();
  const [earth,setEarth]=useState<'loading'|'ready'|'failed'>('loading');
  const [credits,setCredits]=useState(false);
  const [earthSlow,setEarthSlow]=useState(false);
  const pinRef=useRef<HTMLDivElement>(null),selection=useRef(selected);selection.current=selected;
  const {feed,failed}=useStationFeed(!exploring);
  const conditions=useHomeConditions(exploring?undefined:selected,feed);
  const custom=selected&&!stations.some(p=>p.id===selected.id)?selected:undefined;
  const stationProps={station,feed,now,visit:visitStation};
  function pauseAt(p:{lat:number;lon:number;name?:string;id?:number}){
    setPaused(true);setZoom(1);selectPlace(p);globeApiRef.current?.focus(p.lat,p.lon);
  }
  function visitStation(city:CityStation){highlight(city);pauseAt(city);}
  function browse(target:HomeLocation){
    const city=stations.find(c=>c.id===target.id);
    if(city)highlight(city);
    pauseAt(target);
  }
  const [sharedForecast,setSharedForecast]=useState<import('../hourly').SharedHours>();
  useEffect(()=>{
    const q=new URLSearchParams(location.search);
    if(q.get('guest')!=='1'||!q.has('place'))return;
    let active=true;
    const selectedBefore=selection.current;
    const show=async()=>{
      const {sharedCityRequest,sharedCity}=await import('./city-index');
      const request=sharedCityRequest(location.search);
      if(!request)return;
      // The compact station list is already on this page.
      const place=stations.find(p=>p.id===request.id)||await sharedCity(request.id);
      if(!active||selection.current!==selectedBefore)return;
      if(!place){openArticle('search');return;}
      setSharedForecast(request);
      browse(place);
      openArticle(place);
    };
    void show().catch(()=>{if(active&&selection.current===selectedBefore)openArticle('search');});
    return ()=>{active=false;};
  },[]);
  const [problem,setProblem]=useState(false);
  useEffect(()=>{
    if(earth!=='loading'||exploring)return;
    const timeout=window.setTimeout(()=>setEarthSlow(true),4500);
    return ()=>window.clearTimeout(timeout);
  },[earth,exploring]);
  function findCity(){
    if(!selected)visitStation(station);
    openArticle(selected||station);
  }
  function raiseExplore(){
    if(globeUser){void import('cesium').catch(()=>{});setInteractionMode('drag');}
    else location.assign('/auth/login');
  }
  const { data, status, error } = useDashboard(exploring?0:45_000);
  const tle = useIssTle(exploring?0:3600000);
  const tleRef = useRef<[string, string] | null>(null);
  useEffect(() => {
    tleRef.current = tle;
  }, [tle]);

  const [liveIss, setLiveIss] = useState<IssSnapshot | null>(null);

  const [showIss, setShowIss] = useState(true);
  const showIssRef = useRef(showIss);
  useEffect(() => {
    showIssRef.current = showIss;
  }, [showIss]);

  const [showStarlink, setShowStarlink] = useState(false);
  const showStarlinkRef = useRef(showStarlink);
  useEffect(() => {
    showStarlinkRef.current = showStarlink;
  }, [showStarlink]);

  useEffect(() => {
    let active=true;
    if(new URLSearchParams(location.search).get('guest')==='1'){
      setGlobeUser(null);setAuthChecked(true);setInteractionMode('rotate');return;
    }
    const check=async(first?:Promise<LaunchSession>)=>{
      try{
        const data=first?await first:await fetch('/api/globe/me',{cache:'no-store'}).then(async res=>{
          if(!res.ok)throw Error();
          return await res.json() as LaunchSession;
        });
        if(!active)return;
        setGlobeUser(data.user);setAuthChecked(true);
        if(!data.user)setInteractionMode('rotate');
        else if(new URLSearchParams(location.search).get('explore')==='1'){
          setInteractionMode('drag');
          const url=new URL(location.href);url.searchParams.delete('explore');
          history.replaceState(history.state,'',url);
        }
      }catch{if(active){setGlobeUser(null);setAuthChecked(true);setInteractionMode('rotate');}}
    };
    void check(initial);
    const timer=setInterval(()=>void check(),60000);
    const focus=()=>void check();
    window.addEventListener('focus',focus);
    return()=>{active=false;clearInterval(timer);window.removeEventListener('focus',focus);};
  },[]);
  const interactionModeRef = useRef(interactionMode);
  useEffect(() => {
    interactionModeRef.current = interactionMode;
    try {
      sessionStorage.setItem("ionize-interaction", interactionMode);
    } catch {
      /* ignore */
    }
  }, [interactionMode]);

  // Starlink density (drawn count) + brightness — fx4 defaults
  const [starlinkDensity, setStarlinkDensity] = useState(2200);
  const starlinkDensityRef = useRef(starlinkDensity);
  useEffect(() => {
    starlinkDensityRef.current = starlinkDensity;
  }, [starlinkDensity]);
  const [starlinkBrightness, setStarlinkBrightness] = useState(0.76);
  const starlinkBrightnessRef = useRef(starlinkBrightness);
  useEffect(() => {
    starlinkBrightnessRef.current = starlinkBrightness;
  }, [starlinkBrightness]);
  const orbit=useStarlink(globeApiRef,showStarlink&&!exploring,starlinkDensity);

  // Day-hemisphere brightness (shader uDayBoost) — user t104u
  const [dayBrightness, setDayBrightness] = useState(1.35);
  const [sunMode, setSunMode] = useState<"photo" | "live">("photo");
  const [sunAzimuth, setSunAzimuth] = useState(0);
  const sunLightingRef = useRef<SunLighting>({ mode: "photo", azimuth: 0 });
  useEffect(() => {
    sunLightingRef.current = sunMode === "live" ? { mode: "live" } : { mode: "photo", azimuth: sunAzimuth };
  }, [sunMode, sunAzimuth]);
  const dayBrightnessRef = useRef(dayBrightness);
  useEffect(() => {
    dayBrightnessRef.current = dayBrightness;
  }, [dayBrightness]);



  const positions = useRef<Map<string, LatLngMarker>>(new Map());
  const socketIdRef = useRef<string | null>(null);

  const socketIdLiveRef = useRef<string | null>(null);
  const onPartyMessage = useRef<(evt: MessageEvent) => void>(() => {});
  onPartyMessage.current = (evt: MessageEvent) => {
    const message = JSON.parse(evt.data as string) as OutgoingMessage;
    if (message.type === "add-marker") {
      const pos = message.position;
      if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return;
      const sid = socketIdLiveRef.current;
      positions.current.set(pos.id, {
        id: pos.id,
        lat: pos.lat,
        lng: pos.lng,
        size: pos.id === sid ? 0.12 : 0.08,
        self: pos.id === sid,
      });
      setCounter(positions.current.size);
    } else if (message.type === "remove-marker") {
      positions.current.delete(message.id);
      setCounter(positions.current.size);
    }
  };

  const socket = usePartySocket({
    room: "default",
    party: "globe",
    onMessage(evt) {
      onPartyMessage.current(evt as MessageEvent);
    },
  });
  socketIdLiveRef.current = socket.id;
  socketIdRef.current = socket.id;

  useEffect(() => {
    const canvas = canvasRef.current as HTMLCanvasElement | undefined;
    if (!canvas) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      setZoom((z) => {
        const next = z - e.deltaY * 0.001;
        return Math.min(2.4, Math.max(0.55, next));
      });
    };
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, []);

  // Keep WebGL alive across React re-renders / StrictMode / dashboard polls.
  // Destroying here caused Alan fx5 ~10s delayed snap-back to default pose.
  useEffect(() => {
    const canvas = canvasRef.current as HTMLCanvasElement | undefined;
    if (!canvas) return;
    if (globeApiRef.current) return; // already running — do not recreate

    try{
    const globe = createGlobeThree({
      canvas,
      onMapLoaded:ok=>setEarth(ok?'ready':'failed'),
      onPick:p=>{setPaused(true);selectPlace(p);openArticle(p);},
      onManipulate:()=>{setPaused(true);selectPlace(undefined);},
      getPin:()=>pinRef.current&&selection.current?{element:pinRef.current,...selection.current}:undefined,
      getRotationSpeed: () => rotationSpeedRef.current,
      getCloudAmount: () => cloudAmountRef.current,
      getMarkers: () => [...positions.current.values()],
      getTle: () => tleRef.current,
      onIssUpdate: (iss) => {
        setLiveIss((prev) => {
          if (
            prev &&
            iss &&
            Math.abs(prev.latitude - iss.latitude) < 1e-4 &&
            Math.abs(prev.longitude - iss.longitude) < 1e-4
          ) {
            return prev;
          }
          return iss;
        });
      },
      getShowIss: () => showIssRef.current,
      getShowStarlink: () => showStarlinkRef.current,
      getStarlinkDensity: () => starlinkDensityRef.current,
      getStarlinkBrightness: () => starlinkBrightnessRef.current,
      getDayBrightness: () => dayBrightnessRef.current,
      getSunLighting: () => sunLightingRef.current,
      getInteractionMode: () => interactionModeRef.current,
      getPaused: () => exploringRef.current,
    });
    globeApiRef.current = globe;
    }catch{setProblem(true);setEarth("failed");}
    // no cleanup destroy — pagehide below
  }, []);

  useEffect(() => {
    const onHide = (event:PageTransitionEvent) => {
      if(event.persisted)return;
      const g = globeApiRef.current;
      if (!g) return;
      globeApiRef.current = null;
      g.destroy();
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, []);

  // Satellite masks: refresh metadata without re-decoding an unchanged image.
  useEffect(() => {
    const globe = globeApiRef.current;
    if (!globe || exploring) return;
    let cancelled = false;
    let busy = false;
    const controller = new AbortController();

    async function applyLive() {
      if (busy || exploring || document.hidden) return;
      busy = true;
      if (!cloudLoadedRef.current) setCloudStatus("加载卫星云图…");
      try {
        const res = await fetch(`/api/clouds?width=${cloudWidth}`, { signal: controller.signal });
        const meta = await res.json() as CloudMetaPayload | { ok: false; error?: string };
        if (!res.ok || !meta.ok) throw new Error("Cloud provider unavailable");
        if (cancelled) return;
        const result = await globe!.setCloudSource({ mode: "live", url: meta.texturePath, revision: meta.revision });
        if (cancelled || result.error === "stale") return;
        if (!result.ok) throw new Error(result.error);
        cloudLoadedRef.current = true;
        setCloudMeta(meta);
        setCloudStatus(`${meta.width === 4096 ? "4K" : "2K"} 卫星云层 · 约 3 小时更新`);
      } catch (e) {
        if (cancelled) return;
        console.warn("live clouds failed", e);
        if (cloudLoadedRef.current) {
          setCloudStatus("刷新失败，保留上一张卫星云图");
        } else {
          await globe!.setCloudSource({ mode: "animated" });
          if (!cancelled) setCloudStatus("卫星云图暂不可用，显示动画云；稍后自动重试");
        }
      } finally { busy = false; }
    }

    if (cloudMode === "animated") {
      cloudLoadedRef.current = false;
      setCloudMeta(null);
      setCloudStatus("装饰动画云 · 非当前天气");
      void globe.setCloudSource({ mode: "animated" });
      return () => { cancelled = true; controller.abort(); };
    }
    void applyLive();
    const timer = setInterval(applyLive, 15 * 60 * 1000);
    const refreshOnReturn = () => { if (!document.hidden) void applyLive(); };
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [cloudMode, cloudWidth, exploring]);

  const clocks=clocksWithFormat.map(z=>({...z,time:z.clock.format(now),date:z.calendar.format(now)}));

  const panelIss = liveIss
    ? {
        latitude: liveIss.latitude,
        longitude: liveIss.longitude,
        altitude: liveIss.altitude,
        velocity: liveIss.velocity,
        visibility: data?.iss?.visibility ?? "—",
      }
    : data?.iss;

  return (
    <div className={interactionMode === 'drag' && globeUser ? 'page page--explore' : 'page'}>
      <div className="bg-grid" aria-hidden />
      <div className="bg-glow" aria-hidden />

      <header className="topbar">
        <div className="brand">
          <svg className="ion-mark" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
            <circle cx="24" cy="24" r="15"/><ellipse cx="24" cy="24" rx="23" ry="7" transform="rotate(-34 24 24)"/>
            <path d="M16 19q5-9 14-6" strokeLinecap="round"/><circle cx="40" cy="10" r="3" fill="currentColor" stroke="#06121d"/>
          </svg>
          <h1>ionize<span>.club</span></h1>
          <p className="tagline">地球观测台</p>
        </div>
        <button className="search-globe" aria-haspopup="dialog" aria-label="查找城市" title="查找城市和地区"
          onPointerEnter={()=>{void import('./home-place');}} onFocus={()=>{void import('./home-place');}} onTouchStart={()=>{void import('./home-place');}} onClick={()=>openArticle('search')}>
          <FiSearch/><span>查找城市和地区</span>
        </button>
        <div className="live-pill" title="当前在线访客">
          <time className="home-utc">{clocks[2].time} <span>UTC</span></time>
          <span className="pulse" /><strong>{counter||'…'}</strong> 在线
          {!globeUser&&<a href="/auth/login" className="home-login">登录 <FiArrowUpRight/></a>}
          {globeUser&&<button className="session-action" title={globeUser.email} onClick={async()=>{const r=await fetch('/api/globe/logout',{method:'POST'});if(r.ok){setGlobeUser(null);setInteractionMode('rotate');}}}>退出登录</button>}
        </div>
      </header>

      <main className="layout">
        <aside className="rail left-rail">
          <section className="card clocks-card">
            <div className="card-head">
              <h2><FiClock/>世界时钟</h2>
              <span className="chip">LOCAL TIME</span>
            </div>
            <div className="clock-list">
              {clocks.map((c) => (
                <div className="clock-row" key={c.id}>
                  <div>
                    <div className="clock-city">{c.id==='utc'?c.city:<button title={'前往'+c.city} onClick={()=>visitStation(stations[c.id==='sg'?0:1])}>{c.city}<FiArrowUpRight/></button>}</div>
                    <div className="clock-date">{c.date}</div>
                  </div>
                  <div className="clock-time">
                    <span className="clock-digits">{c.time}</span>
                    <span className="clock-tz">{c.label}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <StationCard {...stationProps} custom={custom} conditions={conditions} failed={failed} read={()=>{if(custom)openArticle(custom);else{visitStation(station);openArticle(station);}}}/>
          {status === "loading" && !data && !liveIss ? (
            <SkeletonCard />
          ) : panelIss ? (
            <section className="card iss-card">
              <div className="card-head">
                <h2><FiActivity/>国际空间站</h2>
                <span className="chip glow-chip">ISS</span>
              </div>
              <div className="iss-body">
                <AltitudeGauge altitudeKm={panelIss.altitude} />
                <div className="iss-stats">
                  <div>
                    <span className="muted">纬度 / 经度</span>
                    <strong>
                      {panelIss.latitude.toFixed(2)}°, {panelIss.longitude.toFixed(2)}°
                    </strong>
                  </div>
                  <div>
                    <span className="muted">速度</span>
                    <strong>
                      {formatIssVelocityKms(panelIss.velocity).toFixed(2)} km/s
                    </strong>
                  </div>
                  <div>
                    <span className="muted">光照</span>
                    <strong className="cap">{panelIss.visibility==='daylight'?'日照':panelIss.visibility==='eclipsed'?'地影':panelIss.visibility}</strong>
                  </div>
                </div>
              </div>
              <p className="hint">
                {showIss
                  ? "青色轨迹 · TLE / SGP4 轨道推算"
                  : "轨道已隐藏"}
              </p>
            </section>
          ) : (
            <section className="card error-card">
              <h2><FiActivity/>国际空间站</h2>
              <p>轨道数据暂不可用</p>
            </section>
          )}

        </aside>

        <section className="stage">
          <div className="globe-wrap">
            {dial}
            {interactionMode!=='drag'&&earth!=='ready'&&<div className="earth-wait" role="status">
              <svg aria-hidden="true" viewBox="0 0 100 100">
                <circle cx="50" cy="50" r="47"/><ellipse cx="50" cy="50" rx="22" ry="47"/>
                <ellipse cx="50" cy="50" rx="38" ry="47"/><path d="M3 50H97M50 3V97M10 25Q50 35 90 25M10 75Q50 65 90 75"/>
              </svg>
              {earth==='failed'||problem?<button onClick={()=>location.reload()}>{problem?'无法启动 3D 地球':'地球纹理暂不可用'} · 重试</button>:
                <span>{earthSlow?'仍在载入，可先查看城市':'正在载入地球'}</span>}
            </div>}
            {!exploring&&selected&&earth==='ready'&&<div className="earth-pin-wrap" style={{transform:'scale('+zoom+')'}}>
              <div className="earth-pin" ref={pinRef} hidden><i/>
                <button title="查看地点资料" aria-label="查看所选位置" style={{'--zoom':zoom} as React.CSSProperties} onClick={findCity}>
                  {selected.name||degreeText(selected)} <FiArrowUpRight/>
                </button>
              </div>
            </div>}
            {/* Zoom scales three.js Earth + Fresnel atmosphere together */}
            <div
              className="globe-scene"
              style={{ transform: `scale(${zoom})`, visibility: interactionMode === 'drag' && globeUser ? 'hidden' : 'visible' }}
            >
              <canvas
                ref={canvasRef as LegacyRef<HTMLCanvasElement>}
                className="globe-canvas"
                tabIndex={exploring?-1:0} role="img" aria-label="交互地球，拖动旋转，点选查看附近城市，也可用左右方向键切换城市"
                onKeyDown={e=>{
                  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
                    e.preventDefault();visitStation(stations[(stations.indexOf(station)+(e.key==='ArrowLeft'?-1:1)+stations.length)%stations.length]);
                  }else if(e.key==='Enter'){e.preventDefault();findCity();}
                }}
              />
            </div>
            {interactionMode === 'drag' && globeUser && <Exploration key={globeUser.email} onExit={()=>setInteractionMode('rotate')} onExpired={()=>{setGlobeUser(null);setInteractionMode('rotate');}}/>}
          </div>
          <div className="globe-actions">
            <button className="minor-action" onClick={()=>{if(!rotationSpeed)setRotationSpeed(.001);if(paused||!rotationSpeed)selectPlace(undefined);setPaused(!paused&&rotationSpeed>0);}}>{paused||!rotationSpeed?<><FiPlay/>自转</>:<><FiPause/>暂停</>}</button>
            <button className="explore-action" disabled={!authChecked}
              onPointerEnter={()=>{if(globeUser)void import('./explorer');}}
              onClick={raiseExplore}>
              <FiCompass/>自由探索<FiArrowUpRight/>
            </button>
            <button className="minor-action" onClick={()=>{globeApiRef.current?.wake();settings.current?.showModal();}}><FiSliders/>设置</button>
          </div>
          <p className="globe-caption">{zoom!==1?<button onClick={()=>setZoom(1)}><FiRotateCcw/> 恢复视野 · {Math.round(zoom*100)}%</button>:selected?<button onClick={findCity}>{selected.name?selected.name+' · ':''}{degreeText(selected)} <FiArrowUpRight/></button>:<>拖动旋转 · 点地球看附近城市{authChecked&&!globeUser?' · 登录后自由探索':''}</>}</p>
          <dialog className="globe-dialog" ref={settings} aria-label="地球设置" onClick={e=>{if(e.target===e.currentTarget)settings.current?.close();}}>
          <div className="speed-control card inline-card controls-row">
            <header><h2>地球设置</h2><button aria-label="关闭设置" onClick={()=>settings.current?.close()}><FiX/></button></header>
            <div className="control-block">
              <div className="globe-quality"><span>地球画质</span><small>{settings.current?.open&&globeApiRef.current?.renderStats()}</small></div>
              <div className="segmented quality-options" role="group" aria-label="地球画质">
                {(['fast','auto','fine'] as const).map((mode,i)=><button key={mode} aria-pressed={quality===mode} className={'seg'+(quality===mode?' active':'')}
                  onClick={()=>{setQuality(mode);globeApiRef.current?.setQuality(mode);}}>{['流畅','自动','精细'][i]}</button>)}
              </div>
            </div>
            <div className="control-block">
              <label htmlFor="speedRange">
                自转速度 <b>{rotationSpeed.toFixed(3)}</b>
              </label>
              <input
                id="speedRange"
                type="range"
                min="0"
                max="0.03"
                step="0.001"
                value={rotationSpeed}
                disabled={interactionMode === "drag"}
                onChange={(e) => {setPaused(false);setRotationSpeed(+e.target.value);}}
              />
            </div>
            <div className="control-block">
              <label className="brief-preference"><span>城市简介<small>在自由探索的天气详情下方显示</small></span><input type="checkbox" checked={showBrief} aria-label="城市简介" onChange={e=>setShowBrief(e.target.checked)}/></label>
            </div>
            <div className="control-block">
              <span className="cloud-mode-label" title="国际空间站与星链 · SGP4 轨道推算">轨道图层</span>
              <div className="layer-toggles">
                <label className="layer-toggle"><input type="checkbox" checked={showIss} onChange={e=>setShowIss(e.target.checked)}/>国际空间站</label>
                <label className="layer-toggle"><input type="checkbox" checked={showStarlink} onChange={e=>setShowStarlink(e.target.checked)}/>Starlink</label>
              </div>
              {showStarlink ? (
                <div className="starlink-sliders compact">
                  <label htmlFor="starlinkDensityCtrl">
                    星链密度 <b>{starlinkDensity}</b>
                  </label>
                  <input
                    aria-describedby="orbit-status" id="starlinkDensityCtrl"
                    type="range"
                    min={500}
                    max={8000}
                    step={100}
                    value={starlinkDensity}
                    onChange={(e) => setStarlinkDensity(parseInt(e.target.value, 10))}
                  />
                  <label htmlFor="starlinkBrightCtrl">
                    星链亮度 <b>{Math.round(starlinkBrightness * 100)}%</b>
                  </label>
                  <input
                    id="starlinkBrightCtrl"
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.01}
                    value={starlinkBrightness}
                    onChange={(e) => setStarlinkBrightness(parseFloat(e.target.value))}
                  />
                </div>
              ) : null}
            </div>
            <div className="control-block">
              <div className="sun-control-head">
                <label htmlFor="sunAzimuthRange">太阳方位 <b>{sunMode === "live" ? "实时" : `${sunAzimuth > 0 ? "+" : ""}${sunAzimuth}°`}</b></label>
                <button type="button" className="sun-reset" onClick={() => { setSunAzimuth(0); setSunMode("photo"); }} aria-label="复位太阳方位为正面全亮">↺ 复位</button>
              </div>
              <div className="segmented sun-modes" role="group" aria-label="太阳照明模式">
                <button type="button" className={sunMode === "photo" ? "seg active" : "seg"} aria-pressed={sunMode === "photo"} onClick={() => setSunMode("photo")}>摄影布光</button>
                <button type="button" className={sunMode === "live" ? "seg active" : "seg"} aria-pressed={sunMode === "live"} onClick={() => setSunMode("live")}>真实倾角 / 当前日照</button>
              </div>
              <input id="sunAzimuthRange" type="range" min={-180} max={180} step={1} value={sunAzimuth} disabled={sunMode === "live"} aria-describedby="sunLightingHint" aria-valuetext={`${sunAzimuth}度，${Math.abs(sunAzimuth) < 15 ? "正面全亮" : Math.abs(sunAzimuth) > 165 ? "背光" : "侧光"}`} onChange={(e) => setSunAzimuth(Number(e.target.value))} />
              <div className="sun-range-labels" aria-hidden="true"><span>−180° 背光</span><span>0° 全亮</span><span>+180° 背光</span></div>
              {sunMode === "live" && <p className="cloud-status">{now.toISOString().replace("T"," ").slice(0,19)} UTC · 青线为地轴</p>}
              <p id="sunLightingHint" className="cloud-status">{sunMode === "photo" ? "相对当前视角布光 · ±90° 侧光 · 不代表实际昼夜" : "地轴约 23.44° · 明暗对应当前地理昼夜 · 自转仅改变观察视角"}</p>
            </div>
            <div className="control-block">
              <label htmlFor="dayBrightRange">
                昼侧亮度 <b>{dayBrightness.toFixed(2)}</b>
              </label>
              <input
                id="dayBrightRange"
                type="range"
                min="0.9"
                max="2.2"
                step="0.05"
                value={dayBrightness}
                onChange={(e) => setDayBrightness(parseFloat(e.target.value))}
              />
            </div>
            <div className="control-block">
              <label htmlFor="cloudRange">
                云层浓度 <b>{Math.round(cloudAmount * 100)}%</b>
              </label>
              <input
                id="cloudRange"
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={cloudAmount}
                onChange={(e) => setCloudAmount(parseFloat(e.target.value))}
              />
            </div>
            <div className="control-block cloud-mode-block">
              <span className="cloud-mode-label">云图模式</span>
              <div className="segmented" role="group" aria-label="云图模式">
                <button
                  type="button"
                  className={cloudMode === "animated" ? "seg active" : "seg"}
                  onClick={() => {
                    if (cloudMode === "animated") return;
                    setCloudMode("animated");
                    setCloudStatus("");
                    setCloudMeta(null);
                  }}
                >
                  动画云图
                </button>
                <button
                  type="button"
                  className={cloudMode === "live" ? "seg active" : "seg"}
                  onClick={() => {
                    if (cloudMode === "live") return;
                    setCloudMode("live");
                    setCloudAmount(0.55);
                    setCloudStatus("加载卫星云图…");
                  }}
                >
                  卫星云图
                </button>
              </div>
              {cloudStatus ? (
                <p
                  className={
                    cloudStatus.includes("失败") || cloudStatus.includes("不可用")
                      ? "cloud-status is-error"
                      : "cloud-status"
                  }
                  title={LIVE_CLOUDS_BUILD}
                >
                  {cloudStatus}
                </p>
              ) : null}
              {cloudMode === "live" ? (
                <>
                  <div className="segmented" role="group" aria-label="卫星云图清晰度">
                    {[2048, 4096].map((width) => (
                      <button type="button" key={width} aria-pressed={cloudWidth === width}
                        className={cloudWidth === width ? "seg active" : "seg"}
                        onClick={() => {
                          if (cloudWidth === width) return;
                          setCloudWidth(width); setCloudStatus("切换云图清晰度…");
                        }}>
                        {width === 2048 ? "2K · 省流量" : "4K · 精细云层"}
                      </button>
                    ))}
                  </div>
                  <p className="cloud-status" style={{ opacity: 0.75 }}>
                    云图按观测更新。缺测处与极区保留空白。
                  </p>
                  <p className="cloud-status" style={{ opacity: 0.75 }}>
                    {cloudMeta?cloudUpdateNote(cloudMeta):'正在检查可用云图'}
                  </p>
                  <p className="cloud-status" style={{ opacity: 0.75 }}>
                    <a href="https://github.com/matteason/live-cloud-maps" target="_blank" rel="noreferrer">EUMETSAT / Live Cloud Maps</a>
                    <br />Contains modified EUMETSAT data
                  </p>
                </>
              ) : null}
            </div>
          </div>
          </dialog>
        </section>

        <aside className="rail right-rail">
          <section className="card layers-card">
            <div className="card-head"><h2><FiLayers/>观测图层</h2><span className="chip">LAYERS</span></div>
            <button aria-pressed={showIss} onClick={()=>setShowIss(!showIss)}><i className="legend-dot iss"/>国际空间站 <small>ISS</small></button>
            <button aria-pressed={showStarlink} onClick={()=>setShowStarlink(!showStarlink)}><i className="legend-dot starlink"/>星链 <small>Starlink</small></button>
            <button aria-pressed={sunMode==='live'} onClick={()=>setSunMode(sunMode==='live'?'photo':'live')}><i className="legend-dot sun"/>真实日照 <small>昼夜分界</small></button>
            {showStarlink&&<div id="orbit-status" className="hint orbit-summary" title={orbit.title} role="status">{orbit.label}</div>}
          </section>
          <section className="card markets-card" aria-label="环球数据">
            <div className="station-tabs" role="group" aria-label="地球动态">
              <button aria-pressed={display==='weather'} onClick={()=>setDisplay('weather')}><FiGlobe/>环球天气</button>
              <button aria-pressed={display==='markets'} onClick={()=>setDisplay('markets')}><FiTrendingUp/>全球市场</button>
            </div>
            {display==='weather'?<StationList {...stationProps} unselected={!!custom} start={stationStart} setStart={showStations}/>:<>
            <div className="market-caption">{data?.markets?.some(m=>m.kind==='futures')?'Yahoo · 期货':'Yahoo · 1D'}</div>
            {status === "loading" && !data ? (
              <div className="market-list">
                <SkeletonCard />
                <SkeletonCard />
              </div>
            ) : data?.markets?.length ? (
              <div className="market-list">
                {data.markets.map((m) => {
                  const up = m.change == null ? null : m.change >= 0;
                  return (
                    <article
                      key={m.yahoo}
                      className={`market-item ${
                        up == null ? "" : up ? "up" : "down"
                      }`}
                    >
                      <div className="market-top">
                        <div>
                          <div className="market-symbol">
                            {m.symbol}
                            {m.kind === "futures" ? (
                              <span className="fut-tag"> FUT</span>
                            ) : null}
                          </div>
                          <div className="market-name">{m.name}</div>
                        </div>
                        <div className="market-price">
                          <strong>{formatPrice(m.price, m.currency)}</strong>
                          <span className={`delta ${up ? "up" : "down"}`}>
                            {formatSigned(m.changePct, 2)}%
                          </span>
                        </div>
                      </div>
                      <Sparkline values={m.sparkline} positive={up} />
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="empty">行情暂不可用</p>
            )}
            {data?.updatedAt && (
              <p className="hint">
                更新于{" "}
                {new Intl.DateTimeFormat("en-GB", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  hour12: false,
                  timeZone: "Asia/Singapore",
                }).format(new Date(data.updatedAt))}{" "}
                SGT
              </p>
            )}
            </>}
          </section>
        </aside>
      </main>

      <footer className="footer">
        <div><span>IONIZE</span> <span>·</span> 地球观测台</div>
        <nav>
          <a href="/data/places.html" target="_blank" rel="noreferrer">地名库</a>
          <a href="/data/weather-attribution.html" target="_blank" rel="noreferrer">观测数据</a>
          <button onClick={()=>setCredits(v=>!v)} aria-expanded={credits}>来源与致谢</button>
        </nav>
        {credits&&<div className="home-credits">
          <a href="https://threejs.org/">three.js</a> · <a href="https://npmjs.com/package/partyserver/">PartyServer</a> ·
          CelesTrak GP (ISS) · <a href="https://celestrak.org/NORAD/elements/supplemental/">CelesTrak SupGP (SpaceX)</a> · Open-Meteo · WhereTheISS.at · Yahoo Finance · NASA Blue Marble ·
          <a href="https://github.com/vasturiano/three-globe">three-globe</a> · webgl-earth · EUMETSAT Live Cloud Maps
        </div>}
      </footer>
      {article&&!exploring&&<Suspense fallback={<div className="home-place-load" role="status">正在打开地点资料…</div>}>
        <HomePlace feed={feed} conditions={conditions} target={article} shared={sharedForecast} close={()=>{
          openArticle(undefined);
          if(sharedForecast){
            setSharedForecast(undefined);
            const url=new URL(location.href);
            url.searchParams.delete('forecast');url.searchParams.delete('place');
            history.replaceState(history.state,'',url);
          }
        }} visit={browse}/>
      </Suspense>}
    </div>
  );
}

export function mountHome(initial:Promise<LaunchSession>){
  createRoot(document.getElementById("root")!).render(<App initial={initial}/>);
}
