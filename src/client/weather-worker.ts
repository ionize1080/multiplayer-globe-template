import {encodeWeather,type WeatherJob} from './weather-render';

self.onmessage=async({data}:{data:WeatherJob})=>{
  try{
    const output=await encodeWeather(data,()=>false);
    const transfer=output?[output.color,...(output.arrows?[output.arrows]:[])] as ImageBitmap[]:[];
    self.postMessage(output,{transfer});
  }
  catch{self.postMessage(null);}
};
