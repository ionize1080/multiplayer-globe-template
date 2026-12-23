/** A per-turn, in-memory MCP server. No network listener, ambient browsing
 * permissions, arbitrary URLs, DOM selectors, or cross-tab state. The client
 * relays only validated tools/call requests and their results. */
export const descriptions={
  map_view:'Read the WGS84 target, sampled footprint, visible map layers, times and bearing.',
  nearby_places:'Read nearby settlement labels and reference cities with distances to the target.',
  weather_grid:'Read selected-hour forecast fields, model, wind from true north at the centre and samples in this selection.',
  point_detail:'Read the matching point forecast at the chosen coordinate.',
  map_image:'Read a JPEG crop of map pixels only, including active animated wind paths.'
};
export type MapTool=keyof typeof descriptions;
export type Providers=Partial<Record<MapTool,()=>unknown | Promise<unknown>>>;
export type Call={jsonrpc:'2.0';id:MapTool;method:'tools/call';params:{name:MapTool;arguments:Record<string,never>}};
type Part={type:'text';text:string}|{type:'image';mimeType:'image/jpeg';data:string};
export type Reply={jsonrpc:'2.0';id:MapTool;result:{content:[Part];isError?:boolean}};
export const toolNames=Object.keys(descriptions) as MapTool[];
const version='2025-11-25';
const empty=(v:unknown)=>typeof v==='object'&&!!v&&!Array.isArray(v)&&!Object.keys(v).length;
export function validMapCalls(list:unknown,allowed:MapTool[]):list is Call[]{
  if(!Array.isArray(list)||!list.length||list.length>allowed.length)return false;
  const seen=new Set();
  for(const call of list){
    if(!call||call.jsonrpc!=='2.0'||call.method!=='tools/call'||!allowed.includes(call.id)||
      call.id!==call.params?.name||seen.has(call.id)||!empty(call.params?.arguments))return false;
    seen.add(call.id);
  }
  return true;
}
export function mapMcp(providers:Providers){
  const enabled=toolNames.filter(n=>typeof providers[n]==='function');
  // JSON-RPC messages are passed in memory. Negotiate a known protocol version
  // rather than exposing a remote HTTP address on the user's machine.
  let phase:'fresh'|'ready'|'initialized'|'closed'='fresh';
  const dispatch=async(msg:{jsonrpc:string;id?:string|number;method:string;params?:object})=>{
    const id=msg.id??null;
    const error=(code:number,message:string)=>({jsonrpc:'2.0',id,error:{code,message}});
    if(msg.jsonrpc!=='2.0'||phase==='closed')return error(-32600,'Invalid request');
    if(msg.method==='initialize'&&phase==='fresh'&&id!==null){
      phase='ready';
      return {jsonrpc:'2.0',id,result:{protocolVersion:version,capabilities:{tools:{listChanged:false}},serverInfo:{name:'ionize-map',version:'1.0.0'}}};
    }
    if(msg.method==='notifications/initialized'&&id===null&&phase==='ready'){phase='initialized';return;}
    if(msg.method==='ping')return {jsonrpc:'2.0',id,result:{}};
    if(phase!=='initialized'||id===null)return error(-32600,'Session not ready');
    if(msg.method==='tools/list')return {jsonrpc:'2.0',id,result:{tools:enabled.map(name=>({name,description:descriptions[name],
      inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:name==='point_detail'}}))}};
    if(msg.method!=='tools/call')return error(-32601,'Method not found');
    if(!validMapCalls([msg],enabled))return error(-32602,'Invalid tool or arguments');
    const name=id as MapTool;
    try{
      const value=await providers[name]!();
      if(!value||phase!=='initialized')throw Error('Unavailable');
      const part:Part=name==='map_image'?{type:'image',mimeType:'image/jpeg',data:String(value)}:{type:'text',text:JSON.stringify(value)};
      return {jsonrpc:'2.0',id:name,result:{content:[part]}} satisfies Reply;
    }catch{return {jsonrpc:'2.0',id:name,result:{isError:true,content:[{type:'text',text:'No matching data for this selection.'}]}} satisfies Reply;}
  };
  return {dispatch,close:()=>{phase='closed';},
    async connect(){
      await dispatch({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:version,capabilities:{},clientInfo:{name:'ionize-assistant',version:'1.0.0'}}});
      await dispatch({jsonrpc:'2.0',method:'notifications/initialized'});
      const res=await dispatch({jsonrpc:'2.0',method:'tools/list',id:2});
      if(!res||!('result' in res)||!('tools' in res.result)||!Array.isArray(res.result.tools))throw Error('地图工具不可用');
      return res.result.tools.map(t=>t.name);
    },
    async call(calls:unknown,report:(n:MapTool)=>void){
      if(!validMapCalls(calls,enabled))throw Error('已拒绝超出本次授权的地图请求');
      return await Promise.all(calls.map(call=>{report(call.id);return dispatch(call);}));
    }};
}

export type Position={lat:number;lon:number};
export type Rect={x:number;y:number;width:number;height:number};
export type Selection='view'|'point'|'box';
export function selectionRect(a:{x:number;y:number},b:{x:number;y:number},width:number,height:number,point=false):Rect{
  if(point){
    const r=Math.min(152,width/2,height/2);
    const x=Math.max(0,a.x-r), y=Math.max(0,a.y-r);
    return {x,y,width:Math.min(width,a.x+r)-x,height:Math.min(height,a.y+r)-y};
  }
  const x=Math.max(0,Math.min(a.x,b.x)),y=Math.max(0,Math.min(a.y,b.y));
  return {x,y,width:Math.max(0,Math.min(width,Math.max(a.x,b.x))-x),height:Math.max(0,Math.min(height,Math.max(a.y,b.y))-y)};
}
/** Return the shortest longitude interval, allowing west > east at the date line. */
export function footprint(points:Position[]){
  if(!points.length)return null;
  const xs=points.map(p=>p.lon).sort((a,b)=>a-b),ys=points.map(p=>p.lat);
  let gap=-1,k=0;
  xs.forEach((x,i)=>{const d=(xs[i+1]??xs[0]+360)-x;if(d>gap){gap=d;k=i;}});
  const west=xs[(k+1)%xs.length],east=xs[k];
  return {west,east,south:Math.min(...ys),north:Math.max(...ys),dateLine:west>east};
}
export function distanceKm(a:Position,b:Position){
  const rad=Math.PI/180;
  const h=Math.sin((b.lat-a.lat)*rad/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lon-a.lon)*rad/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,h)));
}
export function shortCoords(p:Position){
  return Math.abs(p.lat).toFixed(3)+'°'+(p.lat>=0?'N':'S')+'  '+Math.abs(p.lon).toFixed(3)+'°'+(p.lon>=0?'E':'W');
}
