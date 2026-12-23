// Keep the same species-group rules for online records and local metadata.
import {bioGroup} from '../src/taxonomy.ts';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const {rows,gbif,inat}=JSON.parse(readFileSync(process.argv[2],'utf8'));
const output='public/data/taxonomy/';
const pages=new Map();
for(const [id,latin,cn,kingdom,phylum,cls,order,family] of rows){
  const layer=kingdom==='Animalia'?'animals':'plants';
  const key=Math.floor(id/50000);
  if(!pages.has(key))pages.set(key,{});
  const group=bioGroup({phylum,class:cls,order,family},layer);
  pages.get(key)[id]=[latin,cn,group,layer[0]];
}
mkdirSync(output,{recursive:true});
let total=0,largest=0;
for(const [key,page] of pages){
  const data=JSON.stringify(page)+'\n';
  const bytes=Buffer.byteLength(data);
  largest=Math.max(largest,bytes);total+=bytes;
  writeFileSync(output+key+'.json',data);
}
const meta={gbif,inat,taxa:rows.length,zh:rows.filter(r=>r[2]).length,buckets:[...pages.keys()]};
console.log({taxa:meta.taxa,zh:meta.zh,buckets:pages.size,largest,total});
writeFileSync(output+'sources.json',JSON.stringify(meta,null,2)+'\n');
