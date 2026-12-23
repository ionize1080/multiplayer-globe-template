"""Generate reviewable WGS84 area candidates from village metadata, never boundary geometry.

Usage: python -m scripts.gazetteer.villages --villages .../villages.csv --bounds ... --out .../candidates.tsv
No updates are applied by this adapter. See README for the review flow.
"""
import argparse, csv, re, json
from collections import Counter,defaultdict
from pathlib import Path
from statistics import median
from .authorities import DATA,HERE,read_tsv,encode,km,sha
from .china import China,GROUPS,WRAPPERS,town_name

COLUMNS='code name lon lat samples total units exact matched span county_distance source'.split()
UNITS=('区','县','市','林区','旗')
VILLAGE_TAIL=re.compile(r'(村民委员会|村委会|社区居民委员会|社区居委会|居民委员会|居委会|行政村|社区|村)$')
UNIT_NAME=re.compile(r'[\u3400-\u9fff]')
CODE=re.compile(r'[1-6]\d{5}(?:(?:\d{3})(?:\d{3})?(?:\d{7})?)?(?:\.0)?$')
def village_root(name):
    base=VILLAGE_TAIL.sub('',name.strip()).removesuffix('社区').removesuffix('村')
    if len(base)<2 or not UNIT_NAME.search(base) or re.search(r'虚拟|类似|[一二三四五六七八九十数字]+居委|^第?[一二三四五六七八九十\d]+$|^辖区$',base):return ''
    return base
def county_root(name):
    return re.sub('[县市区]$','',name)
def valid_box(row):
    box=row.get('bbox')
    if not box:return None
    x,y,a,b=(box[k] for k in ('xmin','ymin','xmax','ymax'))
    if None in (x,y,a,b) or not (72<x<a<136 and 3<y<b<55) or km(x,y,a,b)>65:return None
    return ((x+a)/2,(y+b)/2)

def wanted(cn):
    for r in read_tsv(HERE/'world.tsv'):
        if r['division']:cn.record(r)
    reviewed=DATA/'village-review.tsv'
    earlier={r['code'] for r in read_tsv(reviewed)} if reviewed.exists() else set()
    for r in cn.additional():
        if r['division'] not in earlier:cn.record(r)
    return set(cn.nbs)-set(cn.anchors)-GROUPS-WRAPPERS

def historic_parents(files,by_prefix,active):
    # A retired county code is only a candidate. It still needs independent
    # township and village names in the same prefecture.
    old=defaultdict(set)
    for path in files:
        for r in json.loads(path.read_bytes()):
            k=r['code']
            name=county_root(r['name'])
            if len(name)>=2 and k not in active:
                old[k].update(by_prefix.get((k[:4],name),()))
    return {k:next(iter(links)) for k,links in old.items() if len(links)==1}

def build_index(cn,missing,villages,history):
    by_name=defaultdict(dict)
    by_county=defaultdict(set)
    by_prefix=defaultdict(set)
    towns=defaultdict(dict)
    unique={}
    provinces={c[:2] for c in missing}
    for code,name in cn.nbs.items():
        if code[:2] not in provinces:continue
        if len(code)==6:
            by_county[code[:2],name].add(code)
            by_prefix[code[:4],county_root(name)].add(code)
        if len(code)==9:
            sub=towns[code[:6]]
            term=town_name(name)
            sub[term]=None if term in sub else code
    counts=Counter()
    village_ids=set()
    with villages.open('r',encoding='utf-8-sig',newline='') as f:
        for r in csv.DictReader(f):
            k=r['streetCode'];code=r['code'];a=k[:6]
            if not(code.isnumeric() and len(code)==12 and k in cn.nbs and code[:9]==k and r['areaCode']==a and r['cityCode']==k[:4] and r['provinceCode']==k[:2]) or code in village_ids:
                raise ValueError('Invalid statistical village '+code)
            village_ids.add(code)
            counts.update([a,k])
            name=village_root(r['name'])
            if not name:continue
            if k.startswith('61'):unique[name]=code if name not in unique else None
            if name in by_name[a]:by_name[a][name]=None
            else:by_name[a][name]=code
    if len(village_ids)<550000:raise ValueError('Incomplete statistical village catalogue')
    return (by_name,by_county,by_prefix,towns,historic_parents(history,by_prefix,cn.nbs),unique),counts

def match(row,index,province):
    by_name,by_county,by_prefix,towns,retired,unique=index
    ids={str(v).split('.')[0] for v in row.values() if v and CODE.fullmatch(str(v))}
    names={town_name(v.strip()) for v in row.values() if isinstance(v,str) and 2<=len(v)<=80 and UNIT_NAME.search(v)}
    county={v[:6] for v in ids if v[:6] in by_name}
    former=False
    if not county and ids:
        county={retired[v[:6]] for v in ids if v[:6] in retired}
        former=bool(county)
    if not county and not ids and province=='61':
        choices={unique.get(village_root(n)) for n in names}
        choices.discard(None)
        if len(choices)==1:return next(iter(choices)),False,False,False
    if province and not county:
        for name in names:county.update(by_county.get((province,name),()))
    if not county:
        for v in ids:
            for n in names:
                if n.endswith(UNITS):county.update(by_prefix.get((v[:4],county_root(n)),()))
    if len(county)!=1:return
    area=next(iter(county))
    if province and not area.startswith(province):return
    places=by_name[area];units=towns[area]
    evidence=set()
    for name in names:
        key=places.get(village_root(name))
        if key:evidence.add(key)
        if ('镇' in name or '乡' in name or '街道' in name) and len(name)>4:
            for town in units:
                if units[town] and town in name and not name.endswith(town):
                    key=places.get(village_root(name.split(town,1)[1]))
                    if key and key.startswith(units[town]):evidence.add(key)
    if len(evidence)!=1:return
    key=evidence.pop();k=key[:9]
    same=any(i[:12]==key for i in ids)
    match_name=any(units.get(n)==k for n in names)
    other_name=any(n in units and units[n]!=k for n in names)
    if other_name or (former and not match_name):return
    return key,same,match_name,any(i.startswith(k) for i in ids)

def aggregate(cn,grouped,missing,counts):
    for k in sorted(missing):
        matches=grouped.get(k,{})
        units=len({s[:9] for s in matches})
        if len(matches)<3 or len(matches)*5<counts[k]:continue
        if len(k)==6 and (units<2 or len(matches)*3<counts[k]):continue
        points=[v[0] for v in matches.values()]
        exact=sum(v[1] for v in matches.values())
        confirmed=sum(v[2] or v[1] or v[3] for v in matches.values())
        anonymous=not confirmed and k.startswith('61') and len(k)==9 and len(points)>=6
        if not anonymous and (confirmed<3 or confirmed*2<len(points)):continue
        x=median(p[0] for p in points);y=median(p[1] for p in points)
        # Reject scattered clusters. A location is a representative area only.
        span=km(min(a for a,b in points),min(b for a,b in points),max(a for a,b in points),max(b for a,b in points))
        if span>(25 if anonymous else (30 if len(points)<=4 else 65)):continue
        admin=k[:6] if len(k)==9 and k[:6] in cn.anchors else k[:4]
        if admin not in cn.anchors:continue
        _,lat,lon,_=cn.anchors[admin]
        dist=km(x,y,lon,lat)
        if anonymous and dist>55:continue
        if dist>100 and len(points)<5:continue
        if dist>(200 if k[:2] in ('65','15','54','63','62') else 120):continue
        sources=sorted(set(m[4] for m in matches.values()))
        yield (k,cn.nbs[k],round(x,5),round(y,5),len(matches),counts[k],units,exact,confirmed,round(span,1),round(dist,1),'|'.join(sources))

def main():
    import pyarrow.parquet as pq
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--villages',type=Path,required=True)
    ap.add_argument('--history',type=Path,nargs='*',default=[])
    ap.add_argument('--bounds',type=Path,required=True)
    ap.add_argument('--out',type=Path,required=True)
    args=ap.parse_args()
    cn=China()
    missing=wanted(cn)
    index,counts=build_index(cn,missing,args.villages,args.history)
    grouped=defaultdict(dict)
    seen=Counter()
    files={}
    for file in sorted(args.bounds.glob('*.parquet')):
        src=file.name.split('__')[0]
        pf=pq.ParquetFile(file)
        if 'bbox' not in pf.schema_arrow.names:continue
        columns=[k for k in pf.schema_arrow.names if k not in {'geometry','geom'}]
        files[file.name]=sha(file.read_bytes())
        for batch in pf.iter_batches(columns=columns,batch_size=4096):
            for row in batch.to_pylist():
                p=valid_box(row)
                if p is None:continue
                row.pop('bbox')
                result=match(row,index,{'hubei':'42','shaanxi':'61','shanghai':'31'}.get(src))
                if not result:continue
                key,exact,same,at=result
                seen[src]+=1
                for prefix in (key[:6],key[:9]):
                    if prefix not in missing:continue
                    record=(p,exact,same,at,file.name)
                    prev=grouped[prefix].get(key)
                    if prev and km(*p,*prev[0])>3:
                        grouped[prefix][key]=None
                        continue
                    if key not in grouped[prefix] or (prev and record[1:4]>prev[1:4]):
                        grouped[prefix][key]=record
    for k in grouped:grouped[k]={i:v for i,v in grouped[k].items() if v}
    locations=list(aggregate(cn,grouped,missing,counts))
    args.out.write_bytes(encode(COLUMNS,locations))
    meta={'history':{p.name:sha(p.read_bytes()) for p in args.history},'villages':sha(args.villages.read_bytes()),'bounds':files,'points':len(locations),'matches':sum(seen.values())}
    args.out.with_suffix('.json').write_text(json.dumps(meta,indent=2,ensure_ascii=False)+'\n',encoding='utf8')
    print('matched',sum(seen.values()),'candidates',len(locations),Counter(r[0][:2] for r in locations))
    print('regular',sum(len(r[0])==9 and int(r[0][-3:])<400 for r in locations),'counties',sum(len(r[0])==6 for r in locations))
if __name__=='__main__':main()
