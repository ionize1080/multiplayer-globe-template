import {buildWindPaths,type WindGrid} from './wind-paths';

self.onmessage=({data}:{data:{id:number;grid:WindGrid;dense:boolean}})=>{
  const {id,grid,dense}=data;
  const paths=buildWindPaths(grid,dense);
  // The strip can exceed 7 MB. Pass ownership instead of copying it into
  // the UI thread while the map is panning or the next frame is decoding.
  self.postMessage({id,paths},{transfer:[paths.data.buffer]});
};
