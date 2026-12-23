export type GlobeMode='auto'|'fast'|'fine';
export class GlobeQuality {
 mode:GlobeMode='auto';
 fps=0;
 private level=0;
 private first=0;
 private frames=0;
 private slow=0;
 private fast=0;
 private previous=0;
 scale(size:number,dpr:number){
  const mode=this.mode;
  const cap=mode==='fine'?1440:mode==='fast'?688:[1072,888,736,592][this.level];
  const maxDpr=mode==='fine'?2:mode==='fast'?1.15:[1.8,1.52,1.22,1][this.level];
  return Math.min(Math.max(1,dpr),maxDpr,cap/Math.max(1,size));
 }
 reset(){
  this.frames=0;this.first=0;this.previous=0;this.fps=0;this.slow=0;this.fast=0;
 }
 // Use two sustained slow windows to lower resolution. Require a longer,
 // faster recovery before going back up; never treat a background gap as lag.
 sample(now:number){
  if(!this.previous||now-this.previous>1200||now<this.previous){
   this.reset();this.first=this.previous=now;return false;
  }
  this.previous=now;
  this.frames++;
  const elapsed=now-this.first;
  if(elapsed<1600)return false;
  this.fps=Math.round(1000*this.frames/elapsed);
  this.frames=0;this.first=now;
  if(this.mode!=='auto'||this.fps<8)return false;
  this.slow=this.fps<51?this.slow+1:0;
  this.fast=this.fps>72?this.fast+1:0;
  if(this.slow>=2&&this.level<3){this.level++;this.slow=0;return true;}
  if(this.fast>=10&&this.level>0){this.level--;this.fast=0;return true;}
  return false;
 }
}
