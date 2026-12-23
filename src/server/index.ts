import {hourResponse} from './hourly';
import {starlinkResponse} from './starlink';
import {stations} from '../home-stations';
import {conditionsResponse} from './observatory-conditions';
import {homeWeather,stationResponse} from './home-weather';
import {atlasStats} from './atlas-stats';
import {speciesDetails} from './species';
import {atlasData,atlasRecords} from './atlas';
import {satelliteScene,satelliteTimeline,satelliteImage,SatelliteError} from './satellite';
import {pointLocation} from './location-details';
import { searchPlaces } from './place-search';
import { cityWeather } from './weather-cities';
import { weatherPoint, visibleCityWeather, WeatherLimit } from './weather-access';
import { terrainTile } from './terrain';
import { cloudWidth, cloudMetadata, cloudTexture } from "./clouds";
import {mapAssistant} from './map-assistant';
import { authRoute, globeUser, digest } from './globe-auth';
import { identityClient } from './ionacs-client.mjs';
import {timedForecast} from './timed-forecast';
import {forecastBlock} from './forecast';
import {detailedWind} from './wind-forecast';
import { weatherGrid, weatherTile } from './weather-grid';
import { routePartykitRequest, Server } from "partyserver";

import type { OutgoingMessage, Position } from "../shared";
import type { Connection, ConnectionContext } from "partyserver";

type ConnectionState = {
  position: Position;
};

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
  kind: "spot" | "futures";
  session: "rth" | "futures";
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

const CACHE_TTL_MS = 45_000;
const TLE_CACHE_TTL_MS = 60 * 60 * 1000;

type IssTlePayload = {
  name: string;
  line1: string;
  line2: string;
  fetchedAt: string;
  source: string;
};

let tleCache: { at: number; data: IssTlePayload } | null = null;
let tleInflight: Promise<IssTlePayload> | null = null;

async function fetchIssTle(): Promise<IssTlePayload> {
  const errors: string[] = [];

  // 1) WhereTheISS JSON TLE (most reliable from Workers)
  try {
    const data = await fetchJson<{
      name?: string;
      header?: string;
      line1: string;
      line2: string;
    }>("https://api.wheretheiss.at/v1/satellites/25544/tles");
    if (data.line1 && data.line2) {
      return {
        name: data.header || data.name || "ISS (ZARYA)",
        line1: data.line1.trim(),
        line2: data.line2.trim(),
        fetchedAt: new Date().toISOString(),
        source: "wheretheiss",
      };
    }
    errors.push("wheretheiss: missing lines");
  } catch (e) {
    errors.push(`wheretheiss: ${String(e)}`);
  }

  // 2) Celestrak GP
  try {
    const url = "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=tle";
    const res = await fetch(url, {
      headers: {
        Accept: "text/plain",
        "User-Agent": "ionize.club-dashboard/1.0",
      },
    });
    if (!res.ok) throw new Error(`tle → ${res.status}`);
    const text = (await res.text()).trim();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 3) throw new Error("tle parse failed");
    // Celestrak may return name + 2 lines, or just 2 lines
    const hasName = !lines[0]!.startsWith("1 ");
    return {
      name: hasName ? lines[0]! : "ISS (ZARYA)",
      line1: hasName ? lines[1]! : lines[0]!,
      line2: hasName ? lines[2]! : lines[1]!,
      fetchedAt: new Date().toISOString(),
      source: "celestrak",
    };
  } catch (e) {
    errors.push(`celestrak: ${String(e)}`);
  }

  throw new Error(`tle failed: ${errors.join("; ")}`);
}

async function getIssTle(): Promise<IssTlePayload> {
  const now = Date.now();
  if (tleCache && now - tleCache.at < TLE_CACHE_TTL_MS) return tleCache.data;
  if (tleInflight) return tleInflight;
  tleInflight = fetchIssTle()
    .then((data) => {
      tleCache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      tleInflight = null;
    });
  try {
    return await tleInflight;
  } catch (e) {
    if (tleCache) return tleCache.data;
    throw e;
  }
}

type MarketDef = {
  symbol: string;
  yahoo: string;
  name: string;
  /** When set, used outside US regular trading hours instead of yahoo */
  futuresYahoo?: string;
  futuresSymbol?: string;
  futuresName?: string;
};

const MARKET_DEFS: MarketDef[] = [
  {
    symbol: "S&P 500",
    yahoo: "^GSPC",
    name: "S&P 500",
    futuresYahoo: "ES=F",
    futuresSymbol: "ES",
    futuresName: "E-mini S&P 500",
  },
  {
    symbol: "NASDAQ",
    yahoo: "^IXIC",
    name: "NASDAQ",
    futuresYahoo: "NQ=F",
    futuresSymbol: "NQ",
    futuresName: "E-mini Nasdaq-100",
  },
  { symbol: "HSI", yahoo: "^HSI", name: "Hang Seng" },
  { symbol: "SSE", yahoo: "000001.SS", name: "Shanghai Comp." },
];

/** US equity RTH: Mon–Fri 09:30–16:00 America/New_York (no holiday calendar). */
function isUsEquityRth(date = new Date()): boolean {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).filter((p) => p.type !== "literal").map((p) => [p.type, p.value]),
  ) as { weekday?: string; hour?: string; minute?: string };
  const wd = parts.weekday || "";
  if (wd === "Sat" || wd === "Sun") return false;
  const hour = parseInt(parts.hour || "0", 10);
  const minute = parseInt(parts.minute || "0", 10);
  const mins = hour * 60 + minute;
  // 09:30–16:00 ET inclusive of open, exclusive of close
  return mins >= 9 * 60 + 30 && mins < 16 * 60;
}

const WEATHER_CODES: Record<number, string> = {
  0: "Clear",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Fog",
  51: "Drizzle",
  53: "Drizzle",
  55: "Drizzle",
  61: "Rain",
  63: "Rain",
  65: "Rain",
  71: "Snow",
  80: "Showers",
  81: "Showers",
  95: "Thunderstorm",
};

let dashboardCache: { at: number; data: DashboardPayload } | null = null;
let dashboardInflight: Promise<DashboardPayload> | null = null;

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    signal:AbortSignal.timeout(7500),
    ...init,
    headers: {
      Accept: "application/json",
      "User-Agent": "ionize.club-dashboard/1.0",
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    throw new Error(`${url} → ${res.status}`);
  }
  return (await res.json()) as T;
}

async function fetchIss(): Promise<IssData> {
  const data = await fetchJson<{
    latitude: number;
    longitude: number;
    altitude: number;
    velocity: number;
    visibility: string;
  }>("https://api.wheretheiss.at/v1/satellites/25544");
  // WhereTheISS velocity is km/h (~27575) → store as km/s for the panel
  return {
    latitude: data.latitude,
    longitude: data.longitude,
    altitude: data.altitude,
    velocity: data.velocity / 3600,
    visibility: data.visibility,
  };
}

async function fetchYahooChart(yahoo: string): Promise<{
  price: number | null;
  previousClose: number | null;
  change: number | null;
  changePct: number | null;
  currency: string;
  sparkline: number[];
}> {
  // range=1mo feeds the sparkline only. Yahoo's meta.chartPreviousClose on a
  // multi-week range is the *first* bar of that range (not prior session), so
  // day change MUST come from the daily series / regularMarketChangePercent.
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahoo,
  )}?interval=1d&range=1mo`;
  const data = await fetchJson<{
    chart: {
      result?: Array<{
        meta: {
          regularMarketPrice?: number;
          chartPreviousClose?: number;
          previousClose?: number;
          regularMarketChangePercent?: number;
          currency?: string;
        };
        indicators: { quote: Array<{ close: Array<number | null> }> };
      }>;
      error?: unknown;
    };
  }>(url);

  const result = data.chart.result?.[0];
  if (!result) {
    throw new Error(`No chart for ${yahoo}`);
  }

  const closes = (result.indicators.quote[0]?.close || []).filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  const price = result.meta.regularMarketPrice ?? closes.at(-1) ?? null;
  // Prior trading session close = second-to-last daily close (NOT chartPreviousClose).
  const previousClose = closes.length > 1 ? closes[closes.length - 2] : null;
  const change =
    price != null && previousClose != null ? price - previousClose : null;
  const changePct =
    typeof result.meta.regularMarketChangePercent === "number" &&
    Number.isFinite(result.meta.regularMarketChangePercent)
      ? result.meta.regularMarketChangePercent
      : change != null && previousClose
        ? (change / previousClose) * 100
        : null;

  return {
    price,
    previousClose,
    change,
    changePct,
    currency: result.meta.currency || "USD",
    sparkline: closes.slice(-24),
  };
}

async function fetchMarket(def: MarketDef, preferFutures: boolean): Promise<MarketQuote> {
  const useFutures = Boolean(preferFutures && def.futuresYahoo);
  const yahoo = useFutures ? def.futuresYahoo! : def.yahoo;
  const chart = await fetchYahooChart(yahoo);
  return {
    symbol: useFutures ? def.futuresSymbol || def.symbol : def.symbol,
    yahoo,
    name: useFutures ? def.futuresName || def.name : def.name,
    ...chart,
    kind: useFutures ? "futures" : "spot",
    session: useFutures ? "futures" : "rth",
  };
}

// Preserve the original dashboard contract for older clients. The standalone
// station feed is independent of ISS and stock lookups and shares the same data.
async function fetchSingaporeWeather(db:D1Database): Promise<WeatherData> {
  const detail=(await homeWeather(db)).cities[stations[0].id];
  if(!detail||detail.humidity==null||detail.windSpeed==null||detail.weatherCode==null)
    throw Error('No current city observation');
  return {city:'Singapore',temperature:detail.temperature,humidity:detail.humidity,windSpeed:detail.windSpeed,
    weatherCode:detail.weatherCode,description:WEATHER_CODES[detail.weatherCode]||'Unknown'};
}

async function buildDashboard(db:D1Database): Promise<DashboardPayload> {
  const errors: string[] = [];
  const usRth = isUsEquityRth();
  const preferFutures = !usRth;
  const [issSettled, weatherSettled, ...marketSettled] = await Promise.all([
    fetchIss().then(
      (v) => ({ ok: true as const, v }),
      (e) => ({ ok: false as const, e }),
    ),
    fetchSingaporeWeather(db).then(
      (v) => ({ ok: true as const, v }),
      (e) => ({ ok: false as const, e }),
    ),
    ...MARKET_DEFS.map((def) =>
      fetchMarket(def, preferFutures).then(
        (v) => ({ ok: true as const, v }),
        (e) =>
          // Futures fallback → spot if ES/NQ chart fails
          preferFutures && def.futuresYahoo
            ? fetchMarket(def, false).then(
                (v) => ({ ok: true as const, v }),
                (e2) => ({ ok: false as const, e: e2, def }),
              )
            : Promise.resolve({ ok: false as const, e, def }),
      ),
    ),
  ]);

  const markets: MarketQuote[] = [];
  for (const item of marketSettled) {
    if (item.ok) markets.push(item.v);
    else {
      errors.push(`market:${"def" in item ? item.def.symbol : "?"} failed`);
      console.warn("market fetch failed", item.e);
    }
  }

  if (!issSettled.ok) {
    errors.push("iss failed");
    console.warn("iss fetch failed", issSettled.e);
  }
  if (!weatherSettled.ok) {
    errors.push("weather failed");
    console.warn("weather fetch failed", weatherSettled.e);
  }

  return {
    updatedAt: new Date().toISOString(),
    iss: issSettled.ok ? issSettled.v : null,
    markets,
    weather: weatherSettled.ok ? weatherSettled.v : null,
    errors,
  };
}

async function getDashboard(db:D1Database): Promise<DashboardPayload> {
  const now = Date.now();
  if (dashboardCache && now - dashboardCache.at < CACHE_TTL_MS) {
    return dashboardCache.data;
  }
  if (dashboardInflight) return dashboardInflight;

  dashboardInflight = buildDashboard(db)
    .then((data) => {
      dashboardCache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      dashboardInflight = null;
    });

  try {
    return await dashboardInflight;
  } catch (e) {
    if (dashboardCache) return dashboardCache.data;
    throw e;
  }
}

export class Globe extends Server {
  onConnect(conn: Connection<ConnectionState>, ctx: ConnectionContext) {
    const latitude = ctx.request.cf?.latitude as string | undefined;
    const longitude = ctx.request.cf?.longitude as string | undefined;
    if (!latitude || !longitude) {
      console.warn(`Missing position information for connection ${conn.id}`);
      return;
    }
    const position = {
      lat: parseFloat(latitude),
      lng: parseFloat(longitude),
      id: conn.id,
    };
    conn.setState({ position });

    for (const connection of this.getConnections<ConnectionState>()) {
      try {
        const existing = connection.state?.position;
        // Skip ghost sockets that never got a CF lat/lng (no marker state)
        if (!existing) continue;
        conn.send(
          JSON.stringify({
            type: "add-marker",
            position: existing,
          } satisfies OutgoingMessage),
        );

        if (connection.id !== conn.id) {
          connection.send(
            JSON.stringify({
              type: "add-marker",
              position,
            } satisfies OutgoingMessage),
          );
        }
      } catch {
        this.onCloseOrError(conn);
      }
    }
  }

  onCloseOrError(connection: Connection) {
    this.broadcast(
      JSON.stringify({
        type: "remove-marker",
        id: connection.id,
      } satisfies OutgoingMessage),
      [connection.id],
    );
  }

  onClose(connection: Connection): void | Promise<void> {
    this.onCloseOrError(connection);
  }

  onError(connection: Connection): void | Promise<void> {
    this.onCloseOrError(connection);
  }
}


export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if(url.pathname.startsWith('/auth/')||url.pathname.startsWith('/api/globe/')||url.pathname.startsWith('/api/ionacs/')) {
      try {
        const client=url.origin==='https://map.ionize.club'?'map':url.origin==='https://ionize.club'?'globe':null;
        if(!client) return new Response('Access denied',{status:403});
        const sso=identityClient({app:client,origin:url.origin,service:env.IONACS,home:client==='map'?'/':'/?explore=1'});
        if(url.pathname==='/auth/login')return await sso.start(request);
        if(url.pathname==='/api/ionacs/callback'){
          const result=await sso.finish(request);
          if(result.status===303)result.headers.append('Set-Cookie','__Host-ionize_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0');
          return result;
        }
        if(url.pathname==='/api/globe/logout'){
          const result=await sso.logout(request);
          if(!result.ok)return result;
          const legacy=await authRoute(request,env.MAIL_DB);
          const clear=legacy?.headers.get('Set-Cookie');
          if(clear)result.headers.append('Set-Cookie',clear);
          return result;
        }
        const user=await sso.user(request) || await globeUser(request,env.MAIL_DB);
        if(url.pathname==='/api/globe/me')return Response.json({user},{headers:{'Cache-Control':'private, no-store'}});
        if(!user)return Response.json({error:'请先使用 IONACS 邮箱登录'},{status:401,headers:{'Cache-Control':'no-store'}});
        if(url.pathname==='/api/globe/assistant'||url.pathname==='/api/globe/assistant/keys')
          return await mapAssistant(request,env,user.email,url.pathname.endsWith('/keys'));
        if(request.method==='GET'&&url.pathname==='/api/globe/atlas/stats')return await atlasStats(request,env.ASSETS);
        if(request.method==='GET'&&url.pathname==='/api/globe/atlas/species')return await speciesDetails(request);
        if(request.method==='GET'&&url.pathname==='/api/globe/atlas/records')return await atlasRecords(request);
        if(request.method==='GET'&&url.pathname.startsWith('/api/globe/atlas/'))return await atlasData(request,ctx);
        if(request.method==='GET'&&url.pathname.startsWith('/api/globe/terrain/'))return await terrainTile(request);
        if(request.method==='GET'&&url.pathname==='/api/globe/satellite/timeline')return await satelliteTimeline(request,env,await digest(user.email));
        if(request.method==='GET'&&url.pathname==='/api/globe/satellite/scene')return await satelliteScene(request,env,await digest(user.email));
        if(request.method==='GET'&&url.pathname.startsWith('/api/globe/satellite/image/'))return await satelliteImage(request,env,await digest(user.email),ctx);
        if(request.method==='GET'&&url.pathname==='/api/globe/location')return await pointLocation(request,env.MAIL_DB,await digest(user.email));
        if(request.method==='GET'&&url.pathname==='/api/globe/search')return await searchPlaces(request,env.MAIL_DB,await digest(user.email));
        if(request.method==='GET'&&url.pathname==='/api/globe/city-points')return await visibleCityWeather(request,env.MAIL_DB,await digest(user.email));
        if(request.method==='GET'&&url.pathname==='/api/globe/cities')return await cityWeather(env.MAIL_DB);
        if(request.method==='GET'&&url.pathname==='/api/globe/hourly')return hourResponse(request,env.MAIL_DB,await digest(user.email));
        if(request.method==='GET'&&url.pathname==='/api/globe/wind')return await detailedWind(request,env.MAIL_DB,await digest(user.email),ctx);
        if(request.method==='GET'&&url.pathname==='/api/globe/forecast')return url.searchParams.has('at')?
          await timedForecast(request,env.MAIL_DB,await digest(user.email),ctx):await forecastBlock(request,env.MAIL_DB,ctx);
        if(request.method==='GET'&&url.pathname==='/api/globe/weather')return await weatherGrid(request,env.MAIL_DB);
        if(request.method==='GET'&&url.pathname==='/api/globe/tile')return await weatherTile(request,env.MAIL_DB,await digest(user.email));
        if(request.method==='GET'&&url.pathname==='/api/globe/point')return await weatherPoint(request,env.MAIL_DB,await digest(user.email));
        if(request.method==='GET'&&url.pathname==='/api/globe/clouds')return Response.json(await cloudMetadata(4096),{headers:{'Cache-Control':'private, max-age=300'}});
      } catch(error) { if(error instanceof SatelliteError)return Response.json({error:error.message},{status:error.status,headers:{'Cache-Control':'no-store'}});if(error instanceof WeatherLimit)return Response.json({error:error.message},{status:429,headers:{'Cache-Control':'no-store','Retry-After':'60'}});return Response.json({error:'服务暂不可用，请稍后重试'},{status:503,headers:{'Cache-Control':'no-store'}}); }
    }

    if (request.method === "GET" && url.pathname === "/api/location") {
      const cf = request.cf as Record<string, string | undefined>;
      return Response.json({
        city: cf?.city ?? "",
        latitude: cf?.latitude ?? "",
        longitude: cf?.longitude ?? "",
      });
    }

    if (request.method === "GET" && url.pathname === "/api/iss-tle") {
      try {
        const data = await getIssTle();
        return Response.json(data, {
          headers: {
            "Cache-Control": "public, max-age=300",
            "Access-Control-Allow-Origin": "*",
          },
        });
      } catch (e) {
        return Response.json(
          { error: String(e) },
          { status: 502, headers: { "Access-Control-Allow-Origin": "*" } },
        );
      }
    }

    if(request.method==='GET'&&url.pathname==='/api/observatory/hourly'){
      const scope=await digest('forecast/'+Math.floor(Date.now()/86400000)+'/'+(request.headers.get('CF-Connecting-IP')||'guest'));
      return hourResponse(request,env.MAIL_DB,scope,true);
    }
    if(request.method==='GET'&&url.pathname==='/api/observatory/conditions')return conditionsResponse(request,env.MAIL_DB,ctx);
    if(request.method==='GET'&&url.pathname==='/api/observatory/weather')return stationResponse(request,env.MAIL_DB,ctx);
    if (request.method === "GET" && url.pathname === "/api/dashboard") {
      try {
        // This feed is public and independent of cookies. Never cache a session response.
        const key = new Request(url.origin + "/api/dashboard");
        const edge = caches.default;
        const hit = await edge.match(key).catch(()=>undefined);
        if (hit) return hit;
        const data = await getDashboard(env.MAIL_DB);
        const dashboard = Response.json(data, {
          headers: {
            "Cache-Control": "public, max-age=30",
            "Access-Control-Allow-Origin": "*",
          },
        });
        if (!data.errors.length && Date.now()-Date.parse(data.updatedAt)<15000) {
          ctx.waitUntil(edge.put(key,dashboard.clone()).catch(()=>{}));
        }
        return dashboard;
      } catch (e) {
        return Response.json(
          {
            updatedAt: new Date().toISOString(),
            iss: null,
            markets: [],
            weather: null,
            errors: [String(e)],
          },
          { status: 502 },
        );
      }
    }

    if (request.method === "GET" && (url.pathname === "/api/clouds" || url.pathname === "/api/clouds/texture")) {
      try {
        const width = cloudWidth(url.searchParams.get("width"));
        if (url.pathname.endsWith("/texture")) return await cloudTexture(width, url.searchParams.get("revision"));
        return Response.json(await cloudMetadata(width), {
          headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" },
        });
      } catch (e) {
        console.warn("cloud provider failed", String(e));
        return Response.json({ ok: false, error: "Cloud provider temporarily unavailable" }, {
          status: 502, headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
        });
      }
    }

    if(request.method==='GET'&&url.pathname==='/api/starlink')return starlinkResponse(request,env.MAIL_DB,ctx,env.ASSETS);

    return (
      (await routePartykitRequest(request, { ...env })) ||
      new Response("Not Found", { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;
