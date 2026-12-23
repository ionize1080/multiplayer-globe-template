// NOAA NCEP GFS regular latitude/longitude. Trust only a complete, unmasked
// 0.25° or 1° GRIB2 message with the expected time, product and scanning mode.
// https://www.nco.ncep.noaa.gov/pmb/docs/grib2/grib2_doc/grib2_temp7-3.shtml
export const gribFields=[
  ['TMP','2 m above ground',0,0,103,2],
  ['RH','2 m above ground',1,1,103,2],
  ['PRMSL','mean sea level',3,1,101,0],
  ['TCDC','entire atmosphere',6,1,10,0],
  ['UGRD','10 m above ground',2,2,103,10],
  ['VGRD','10 m above ground',2,3,103,10]
] as const;

function check(ok:unknown,why:string):asserts ok{
  if(!ok)throw Error('Unexpected GFS '+why);
}
function signed(n:number,bits:number){
  const sign=2**(bits-1);
  return n>=sign?sign-n:n;
}

// GRIB template 5.3. Each of the three group descriptors starts on an octet
// boundary. Padding at the end of the message is followed by the 7777 trailer.
function unpack(view:DataView,off:number,start:number,stop:number,count:number){
  const reference=view.getFloat32(off+11);
  const step=2**signed(view.getUint16(off+15),16);
  const scale=10**-signed(view.getUint16(off+17),16);
  const nbits=view.getUint8(off+19),groups=view.getUint32(off+31);
  const minWidth=view.getUint8(off+35),widthBits=view.getUint8(off+36);
  const minLength=view.getUint32(off+37),stride=view.getUint8(off+41);
  const tail=view.getUint32(off+42),lengthBits=view.getUint8(off+46);
  const order=view.getUint8(off+47),octets=view.getUint8(off+48);
  check(view.getUint8(off+21)===1&&view.getUint8(off+22)===0&&
    groups>0&&groups<=count&&order>=1&&order<=2&&octets>=1&&octets<=3&&
    Number.isFinite(reference+step+scale),'group metadata');
  let bit=start*8;
  function read(n:number){
    if(!n)return 0;
    const word=view.getUint32(bit>>>3)<<(bit&7);
    bit+=n;
    return word>>>(32-n);
  }
  const bits=octets*8;
  const first=read(bits),second=order===2?read(bits):0;
  const minDiff=signed(read(bits),bits);
  function descriptors(width:number){
    check(width<=24&&bit+width*groups<=stop*8,'descriptor length');
    const values=new Uint32Array(groups);
    for(let g=0;g<groups;g++)values[g]=read(width);
    bit=(bit+7)&~7;
    return values;
  }
  const bases=descriptors(nbits),widths=descriptors(widthBits),lengths=descriptors(lengthBits);
  const data=new Float32Array(count);
  let pos=0,previous=0,delta=0;
  for(let g=0;g<groups;g++){
    const width=widths[g]+minWidth;
    const size=g===groups-1?tail:minLength+stride*lengths[g];
    const base=bases[g]+minDiff;
    check(width<=24&&pos+size<=count&&bit+size*width<=stop*8,'group bounds');
    const end=pos+size;
    while(pos<end){
      const diff=base+read(width);
      if(pos===0)previous=first;
      else if(order===1)previous+=diff;
      else if(pos===1){previous=second;delta=second-first;}
      else {delta+=diff;previous+=delta;}
      data[pos++]=(reference+previous*step)*scale;
    }
  }
  check(pos===count&&Math.ceil(bit/8)===stop,'field length');
  return data;
}

export function decodeGrib(buffer:ArrayBuffer,channel:number,resolution:.25|1,valid:number){
  const view=new DataView(buffer);
  const u8=(n:number)=>view.getUint8(n),u16=(n:number)=>view.getUint16(n),u32=(n:number)=>view.getUint32(n);
  const end=buffer.byteLength-4;
  check(end>200&&end<3000000&&u32(0)===0x47524942&&u8(6)===0&&u8(7)===2&&
    u32(8)===0&&u32(12)===buffer.byteLength&&u32(end)===0x37373737,'envelope');
  const offsets:number[]=[];
  for(let p=16;p<end;){
    const section=u8(p+4),bytes=u32(p);
    check(section>0&&section<=7&&!offsets[section]&&bytes>=5&&p+bytes<=end,'sections');
    offsets[section]=p;p+=bytes;
  }
  const [,time,,grid,product,packing,mask,data]=offsets;
  const w=360/resolution,h=180/resolution+1;
  check(time===16&&u32(time)>=21&&u16(time+5)===7&&grid&&u32(grid)===72&&u16(grid+12)===0&&
    u32(grid+6)===w*h&&u32(grid+30)===w&&u32(grid+34)===h&&
    u32(grid+46)===90000000&&u32(grid+50)===0&&u32(grid+55)===0x80000000+90000000&&
    u32(grid+59)===(360-resolution)*1e6&&u32(grid+63)===resolution*1e6&&
    u32(grid+67)===resolution*1e6&&u8(grid+71)===0,'grid');
  const [,,category,field,level,altitude]=gribFields[channel];
  check(product&&u32(product)===34&&u16(product+7)===0&&u8(product+9)===category&&
    u8(product+10)===field&&u8(product+22)===level&&u8(product+23)===0&&u32(product+24)===altitude,'product');
  const run=Date.UTC(u16(time+12),u8(time+14)-1,u8(time+15),u8(time+16),u8(time+17),u8(time+18));
  check(u8(product+17)===1&&run+u32(product+18)*3600000===valid,'valid time');
  check(packing&&u32(packing)===49&&u16(packing+9)===3&&u32(packing+5)===w*h&&
    mask&&u32(mask)===6&&u8(mask+5)===255&&data&&data+u32(data)===end,'packing');
  return unpack(view,packing,data+5,end,w*h);
}

export function ranges(index:string,stamp:string,hours:number){
  const rows=index.trim().split(/\r?\n/).map(row=>row.split(':'));
  return gribFields.map(([name,level])=>{
    const found=rows.findIndex(p=>p[2]==='d='+stamp&&p[3]===name&&p[4]===level&&p[5]===hours+' hour fcst');
    check(found>=0&&found<rows.length-1,'field index');
    const start=Number(rows[found][1]),end=Number(rows[found+1][1])-1;
    check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end>=start+200&&end-start<3000000,'byte range');
    return {start,end};
  });
}

// Each hourly GFS file is shared by every region. Retrieve only the six
// instantaneous 2 m, 10 m, sea-level and cloud messages, never an averaged field.
export function forecastRun(now:number,previous=false,at?:number){
  const hour=3600000;
  // Leave time for the complete forecast to be published after initialisation.
  const valid=at??Math.round(now/hour)*hour;
  const issued=at===undefined?now:Math.min(now,valid);
  const run=Math.floor((issued-4.5*hour)/(6*hour))*6*hour-(previous?6*hour:0);
  const lead=(valid-run)/hour;
  const stamp=new Date(run).toISOString().slice(0,13).replace(/[-T]/g,'');
  const path='https://storage.googleapis.com/global-forecast-system/gfs.'+stamp.slice(0,8)+'/'+stamp.slice(8)+
    '/atmos/gfs.t'+stamp.slice(8)+'z.pgrb2.0p25.f'+String(lead).padStart(3,'0');
  return {path,stamp,lead,valid};
}

async function rangeData(path:string,{start,end}:{start:number;end:number},signal:AbortSignal){
  const response=await fetch(path,{signal,headers:{Range:'bytes='+start+'-'+end},redirect:'manual'});
  if(response.status!==206||!response.headers.get('Content-Range')?.startsWith('bytes '+start+'-'+end+'/')||
    (response.headers.has('Content-Length')&&Number(response.headers.get('Content-Length'))!==end-start+1)){
    await response.body?.cancel();
    throw Error('GFS range '+response.status+' size '+(response.headers.get('Content-Length')||'unset').slice(0,9));
  }
  const buffer=await response.arrayBuffer();
  check(buffer.byteLength===end-start+1,'partial length');
  return buffer;
}

export type PackedGfs={valid:number;stamp:string;packed:Int16Array};
const size=1440*721;
export function packFields(messages:ArrayBuffer[],valid:number){
  check(messages.length===6,'field count');
  const packed=new Int16Array(size*6);
  for(let i=0;i<6;i++){
    const plane=decodeGrib(messages[i],i,.25,valid);
    for(let j=0;j<size;j++){
      const value=i===0?plane[j]-273.15:i===2?plane[j]/100:plane[j];
      const ok=i===2?value>=800&&value<=1150:i===1||i===3?value>=0&&value<=100.1:Math.abs(value)<200;
      packed[j*6+i]=ok?Math.round(value*10):-32768;
    }
  }
  return packed;
}

export async function fetchGrib(now:number,at?:number):Promise<PackedGfs>{
  const deadline=AbortSignal.timeout(11500);
  for(const previous of [false,true]){
    const {stamp,lead,valid,path}=forecastRun(now,previous,at);
    const idx=await fetch(path+'.idx',{signal:deadline,redirect:'manual'});
    if(idx.status===404&&!previous){await idx.body?.cancel();continue;}
    check(idx.ok&&Number(idx.headers.get('Content-Length'))<=150000,'index response '+idx.status);
    const columns=ranges(await idx.text(),stamp,lead);
    const messages=await Promise.all(columns.map(r=>rangeData(path,r,deadline)));
    return {stamp,valid,packed:packFields(messages,valid)};
  }
  throw Error('No published GFS run');
}
