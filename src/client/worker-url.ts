type Job='terrain'|'atlas'|'weather'|'wind'|'orbit';
declare const __IONIZE_WORKERS__:Record<Job,string>;

// Direct test bundles do not run through the production build.
export function workerUrl(name:Job){
  return typeof __IONIZE_WORKERS__==='undefined'?'/dist/'+name+'-worker.js':__IONIZE_WORKERS__[name];
}
