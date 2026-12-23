import type {OMMJsonObject} from 'satellite.js';

// Send only the mean elements used by satellite.js. Keep NORAD ids as numbers,
// including the six-digit catalog that does not fit in legacy TLE records.
export type Elements=[number,number,number,number,number,number,number,number,number,number,number];
export type Track=[string,string]|Elements;
export type StarCatalog={
  source:'CelesTrak SupGP'|'CelesTrak OMM'|'CelesTrak TLE'|'sample';
  count:number;fetchedAt:string;stale?:boolean;tles:Track[];
};
export function packElements(p:OMMJsonObject):Elements|undefined{
  if(!p?.EPOCH||typeof p.EPOCH!=='string')return;
  const time=Date.parse(p.EPOCH.endsWith('Z')?p.EPOCH:p.EPOCH+'Z');
  const row:Elements=[+p.NORAD_CAT_ID,time,+p.MEAN_MOTION,+p.ECCENTRICITY,+p.INCLINATION,
    +p.RA_OF_ASC_NODE,+p.ARG_OF_PERICENTER,+p.MEAN_ANOMALY,+p.BSTAR,+p.MEAN_MOTION_DOT,+p.MEAN_MOTION_DDOT];
  if(row.every(Number.isFinite)&&Number.isSafeInteger(row[0])&&row[0]>0&&row[2]>0&&row[2]<18&&row[3]>=0&&row[3]<1&&row[4]>=0&&row[4]<=180)return row;
}
export function unpackElements(p:Elements):OMMJsonObject{
  return {OBJECT_NAME:'STARLINK',OBJECT_ID:'',ELEMENT_SET_NO:0,
    NORAD_CAT_ID:p[0],EPOCH:new Date(p[1]).toISOString(),MEAN_MOTION:p[2],ECCENTRICITY:p[3],
    INCLINATION:p[4],RA_OF_ASC_NODE:p[5],ARG_OF_PERICENTER:p[6],MEAN_ANOMALY:p[7],
    BSTAR:p[8],MEAN_MOTION_DOT:p[9],MEAN_MOTION_DDOT:p[10]};
}
export function sampleEvenly<T>(rows:T[],max:number):T[]{
  const n=Math.max(0,Math.floor(max));
  if(rows.length<=n)return rows;
  // A fractional stride avoids losing up to half the requested objects.
  return Array.from({length:n},(_,i)=>rows[Math.floor((i+.5)*rows.length/n)]);
}
export function parseTles(text:string):[string,string][]{
  const lines=text.split(/\r\n?|\n/);
  const list:[string,string][]=[];
  for(let i=1;i<lines.length;i++){
    const a=lines[i-1].trim(),b=lines[i].trim();
    if(a.startsWith('1 ')&&b.startsWith('2 ')&&a.length>=68&&b.length>=68&&a.slice(2,7)===b.slice(2,7))list.push([a,b]);
  }
  return list;
}

/** CelesTrak recommends the smaller, lossless CSV encoding. Decode by column
 * name: supplemental element files have two more fields than ordinary OMM. */
export function parseOrbitCsv(text:string):Elements[]{
  const [first,...lines]=text.trim().split(/\r?\n/);
  const header=first.replace(/^\uFEFF/,'').split(',').map(s=>s.trim());
  const columns=['NORAD_CAT_ID','EPOCH','MEAN_MOTION','ECCENTRICITY','INCLINATION','RA_OF_ASC_NODE',
    'ARG_OF_PERICENTER','MEAN_ANOMALY','BSTAR','MEAN_MOTION_DOT','MEAN_MOTION_DDOT'] as const;
  const indices=columns.map(k=>header.indexOf(k));
  const name=header.indexOf('OBJECT_NAME');
  if(name<0||indices.includes(-1))throw Error('Unexpected orbit columns');
  const rows=new Map<number,Elements>();
  for(const line of lines){
    const cells=line.split(',');
    if(cells.length!==header.length||!/^STARLINK[- ]/i.test(cells[name]))continue;
    const raw=indices.map(i=>cells[i].trim());
    if(raw.some(s=>!s))continue;
    const record=Object.fromEntries(columns.map((k,i)=>[k,raw[i]]));
    const element=packElements(record as unknown as OMMJsonObject);
    if(!element)continue;
    const prev=rows.get(element[0]);
    if(!prev||prev[1]<element[1])rows.set(element[0],element);
  }
  return Array.from(rows.values());
}
