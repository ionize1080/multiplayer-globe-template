// A resize changes the frustum and can itself emit camera movement events.
// Keep resolution independent of those events, including during a flight.
export function renderScale(width:number,height:number,dpr:number){
  const area=Math.max(1,width*height);
  // Keep small-screen text crisp and avoid shading ~1.75M pixels for a
  // 1M-CSS-pixel desktop frame. Labels are composited at native device DPI.
  return Math.min(dpr,1.6,Math.sqrt(2200000/area),Math.max(1,Math.sqrt(1140000/area)))/dpr;
}

// Short pans should not spend a full second easing through a few pixels.
export function flightSeconds(distance:number,height:number,normal:number,globe:boolean){
  if(!globe||distance>=height*2)return normal;
  if(distance<height*.00025)return 0;
  return Math.min(normal,.32+.38*distance/height);
}
