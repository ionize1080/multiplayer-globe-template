import {windSampler,type WindFrame} from '../wind-grid';
import {forecastSampler,type ForecastBlock} from '../forecast-block';
import {fieldColor,type WeatherField} from './weather-palettes';
import {interpolate,wrapLongitude,type Bounds,type WeatherGrid,type WeatherTile} from '../weather-tiles';
const windStops=[[0,31,70,112],[3,28,121,167],[6,23,163,163],[10,87,193,137],[15,242,203,85],[20,248,128,64],[25,218,71,109],[30,137,64,159]];
export const windGradient='linear-gradient(90deg,'+windStops.map(([v,r,g,b])=>'rgb('+[r,g,b].join(',')+') '+(v/30*100)+'%').join(',')+')';
const temperatureStops=[[-40,53,39,132],[-20,51,104,202],[0,58,177,207],[10,104,202,169],[20,235,220,127],[30,243,156,78],[40,213,75,63],[50,141,34,83]];
export function weatherColor(value:number,temperature:boolean):number[]{
  const stops=temperature?temperatureStops:windStops,t=value;
  let i=0;while(i<stops.length-2&&t>stops[i+1][0])i++;
  const a=stops[i],b=stops[i+1],f=Math.max(0,Math.min(1,(t-a[0])/(b[0]-a[0])));
  return [1,2,3].map(k=>Math.round(a[k]*(1-f)+b[k]*f));
}
export function weatherSampler(global:WeatherGrid|null,tiles:WeatherTile[]){
  const level=tiles[0],size=level?level.resolution*4:0;
  const lookup=new Map(tiles.map(t=>[`${t.x}/${t.y}`,t]));
  return (latitude:number,longitude:number)=>{
    const lon=wrapLongitude(longitude),lat=Math.max(-90,Math.min(90-1e-9,latitude));
    const tile=level?lookup.get(`${Math.floor((lon+180)/size)}/${Math.floor((lat+90)/size)}`):undefined;
    if(tile){
      const x=Math.max(0,Math.min(4,(lon-tile.west)/tile.resolution)),y=Math.max(0,Math.min(4,(lat-tile.south)/tile.resolution));
      const left=Math.min(3,Math.floor(x)),bottom=Math.min(3,Math.floor(y)),i=bottom*5+left;
      return interpolate(tile.points,[i,i+1,i+5,i+6],x-left,y-bottom);
    }
    if(!global||lat<-75||lat>75)return {temperature:null,wind:null,u:null,v:null};
    const x=(lon+180)/15,y=(lat+75)/15,left=Math.floor(x),right=(left+1)%24,bottom=Math.min(9,Math.floor(y));
    return interpolate(global.points,[bottom*24+left,bottom*24+right,(bottom+1)*24+left,(bottom+1)*24+right],x-left,y-bottom);
  };
}
export async function drawWeather(bounds:Bounds,global:WeatherGrid|null,tiles:WeatherTile[],temperature:boolean,wind:boolean,width:number,height:number,cancelled:()=>boolean,field:WeatherField='temperature',blocks:ForecastBlock[]=[],detail?:WindFrame){
  const makeCanvas=()=>typeof document==='undefined'?new OffscreenCanvas(1,1):document.createElement('canvas');
  const canvas=makeCanvas();canvas.width=width;canvas.height=height;
  // Interpolate the smooth field on a
  // smaller surface, then composite contours and wind vectors at full resolution.
  const raster=makeCanvas();
  const stride=detail&&!temperature?2:3;
  const w=raster.width=Math.ceil(width/stride),h=raster.height=Math.ceil(height/stride);
  const ctx=canvas.getContext('2d') as CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D,brush=raster.getContext('2d') as CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D,pixels=brush.createImageData(w,h),sample=windSampler(blocks.length?forecastSampler(blocks,field):weatherSampler(global,tiles),detail,temperature);
  const east=bounds.east<=bounds.west?bounds.east+360:bounds.east;
  const at=(x:number,y:number)=>sample(bounds.north-(y+.5)/height*(bounds.north-bounds.south),bounds.west+(x+.5)/width*(east-bounds.west));
  let slice=performance.now();
  for(let y=0;y<h;y++){
    if(typeof document!=='undefined'&&y%8===0&&performance.now()-slice>6){await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));if(cancelled())return null;slice=performance.now();}
    for(let x=0;x<w;x++){
      const data=at((x+.5)*width/w-.5,(y+.5)*height/h-.5),value=temperature?data.temperature:data.wind;
      if(value===null)continue;const i=(y*w+x)*4,color=temperature?fieldColor(value,field):weatherColor(value,false);
      pixels.data[i]=color[0];pixels.data[i+1]=color[1];pixels.data[i+2]=color[2];pixels.data[i+3]=255;
    }
  }
  brush.putImageData(pixels,0,0);
  ctx.drawImage(raster,0,0,width,height);
  // Thin 5°C contours expose actual field structure without adding fake texture.
  if(temperature&&field==='temperature'&&(tiles.length||blocks.some(t=>t.step===.25))){
    ctx.strokeStyle='rgba(255,255,255,.22)';ctx.lineWidth=.65;
    for(let y=0;y<height-12;y+=12)for(let x=0;x<width-12;x+=12){
      const corners=[[x,y],[x+12,y],[x+12,y+12],[x,y+12]];
      const values=corners.map(([a,b])=>at(a,b).temperature);if(values.some(v=>v===null))continue;
      const nums=values as number[];
      for(let t=Math.ceil(Math.min(...nums)/5)*5;t<=Math.max(...nums);t+=5){
        const hits:number[][]=[];
        for(let i=0;i<4;i++){const j=(i+1)%4,a=nums[i],b=nums[j];if((a<t)===(b<t))continue;const f=(t-a)/(b-a);hits.push([corners[i][0]+(corners[j][0]-corners[i][0])*f,corners[i][1]+(corners[j][1]-corners[i][1])*f]);}
        if(hits.length===2){ctx.beginPath();ctx.moveTo(hits[0][0],hits[0][1]);ctx.lineTo(hits[1][0],hits[1][1]);ctx.stroke();}
      }
    }
  }
  const arrows=makeCanvas();arrows.width=wind?width:1;arrows.height=wind?height:1;
  if(wind){const pen=arrows.getContext('2d') as CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D;
    for(let y=32;y<height;y+=64)for(let x=32;x<width;x+=64){
      const data=at(x,y);if(data.u===null||data.v===null||data.wind===null||data.wind<.2)continue;
      pen.save();pen.translate(x,y);pen.rotate(Math.atan2(-data.u,-data.v));
      pen.strokeStyle=temperature?`rgb(${weatherColor(data.wind,false).join(',')})`:'#f5faff';pen.lineWidth=2;pen.shadowColor='#172434';pen.shadowBlur=2;
      pen.beginPath();pen.moveTo(0,-10);pen.lineTo(0,10);pen.lineTo(-4,4);pen.moveTo(0,10);pen.lineTo(4,4);pen.stroke();pen.restore();
    }
  }
  return {canvas,arrows};
}

export type WeatherJob={detail?:WindFrame;bounds:Bounds;blocks:ForecastBlock[];fallback:WeatherGrid|null;temperature:boolean;wind:boolean;width:number;height:number;field:WeatherField};
export type WeatherImages={color:ImageBitmap|HTMLCanvasElement;arrows:ImageBitmap|HTMLCanvasElement|null};
function surface(canvas:HTMLCanvasElement|OffscreenCanvas){
  return 'transferToImageBitmap' in canvas?canvas.transferToImageBitmap():canvas;
}
export async function encodeWeather(job:WeatherJob,cancelled:()=>boolean):Promise<WeatherImages|null>{
  const {bounds,blocks,temperature,wind,width,height,field}=job;
  const fallback=job.fallback&&field!=='temperature'?{...job.fallback,points:job.fallback.points.map(p=>({...p,temperature:p[field]??null}))}:job.fallback;
  const result=await drawWeather(bounds,fallback,[],temperature,wind,width,height,cancelled,field,blocks,job.detail);
  if(!result||cancelled())return null;
  return {color:surface(result.canvas),arrows:wind?surface(result.arrows):null};
}
