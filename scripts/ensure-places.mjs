// The reviewed inputs are tracked. Restore the derived map/search pages
// offline for fresh checkouts and after an approved source revision.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,basename} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const gazetteer=resolve(root,'scripts/gazetteer');
const tiles=resolve(root,'public/data/reference');
const compiler=resolve(root,'scripts/city-populations.py');
const json=name=>JSON.parse(readFileSync(resolve(tiles,name+'.json'),'utf8'));
const pages=n=>Array.from({length:n},(_,i)=>String(i));
const sha=bytes=>createHash('sha256').update(bytes).digest();

// Keep in sync with version() in city-populations.py, including CRLF checkouts.
function revision(){
  const h=createHash('sha256');
  const list=(dir,re)=>readdirSync(dir).filter(s=>re.test(s)).map(s=>resolve(dir,s));
  const inputs=[compiler,resolve(gazetteer,'world.tsv'),...list(gazetteer,/\.py$/),
    ...list(resolve(gazetteer,'data'),/\.(json|tsv)$/)];
  for(const file of inputs.sort()){
    const data=readFileSync(file);
    h.update(basename(file));
    h.update(sha(data.includes(13)?data.toString('utf8').replaceAll('\r\n','\n'):data));
  }
  return h.digest('hex').slice(0,16);
}
function complete(expected){
  try{
    const manifest=json('index'),divisions=json('divisions/index');
    if([manifest,divisions,json('priority'),json('geonames-source')].some(m=>m.revision!==expected))return false;
    if(!readFileSync(resolve(root,'src/client/city-version.ts'),'utf8').includes('?v='+expected))return false;
    const required={
      '':['city-search',...manifest.tiles.map(id=>id+'.places')],
      'towns':manifest.towns,'near':manifest.near,'profiles':pages(512),
      'search':pages(256),'hints':pages(256),'divisions':Object.keys(divisions.provinces)
    };
    return Object.entries(required).every(([dir,keys])=>keys.length>0&&
      keys.every(key=>statSync(resolve(tiles,dir,key+'.json'),{throwIfNoEntry:false})?.size>0));
  }catch(error){
    if(error.code==='ENOENT'||error instanceof SyntaxError)return false;
    throw error;
  }
}
const expected=revision();
if(!complete(expected)){
  console.log('Rebuilding offline gazetteer '+expected+' (Python 3.10+).');
  const runners=process.env.PYTHON?[process.env.PYTHON]:process.platform==='win32'?['python','py']:['python3','python'];
  let done=false;
  for(const bin of runners){
    const result=spawnSync(bin,['-X','utf8',compiler],{cwd:root,stdio:'inherit'});
    if(result.error?.code==='ENOENT')continue;
    if(result.error)throw result.error;
    if(result.status!==0)throw Error('Gazetteer compiler failed. Set PYTHON to a Python 3.10+ executable.');
    done=true;
    break;
  }
  if(!done||!complete(expected))throw Error('Incomplete gazetteer. Run npm run places:build with Python 3.10+.');
}
