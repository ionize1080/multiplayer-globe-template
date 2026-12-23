"""Compile the IONIZE gazetteer with Python 3.10+. No network or translation APIs."""
import hashlib, json, re, unicodedata, itertools
from collections import Counter,defaultdict
from pathlib import Path
from gazetteer.authorities import HERE,ROOT,DATA,read_tsv
from gazetteer.settlements import Settlements
from gazetteer.sync import manifest as source_manifest
from gazetteer.reviews import Reviews, WITHHELD, SEARCH_EXCLUSIONS
from gazetteer.china import China, SYNTHETIC, GROUPS, WRAPPERS, hierarchy, parent

catalogue=HERE/'world.tsv'
sources=source_manifest()['sources']
editions={key:sources[key]['year'] for key in ('nbs','mca')}
tiles=ROOT/'public/data/reference'
def read(path):
    return json.loads(path.read_bytes())
def pack(data):
    return json.dumps(data,ensure_ascii=False,separators=(',',':'))
def write(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    raw=(pack(data)+'\n').encode()
    if not path.is_file() or path.read_bytes()!=raw:path.write_bytes(raw)
def tile(x,y,step):
    return f'{int((x+180)//step)}-{int((y+90)//step)}'
def normalize(name):
    s=unicodedata.normalize('NFKD',name.lower())
    return re.sub(r"[\u0300-\u036f\s'’.-]",'',s)
def bucket(term):
    h=0
    for c in term:h=(31*h+ord(c))%256
    return h
def version(paths):
    h=hashlib.sha256()
    for p in sorted(paths):
        h.update(p.name.encode())
        h.update(hashlib.sha256(p.read_bytes().replace(b'\r\n',b'\n')).digest())
    return h.hexdigest()
def roworder(r):
    return r[5],-r[9],r[6]
def autocomplete(part,prefixes):
    """Use the same leading hits as a submitted search, in a much smaller download."""
    result={}
    for key in sorted(part.keys()|prefixes.keys()):
        if not key:continue
        han='\u3400'<=key[0]<='\u9fff'
        if not ((1 if han else 2)<=len(key)<=(3 if han else 4)):continue
        candidates=part.get(key,[])[:7]
        if len(candidates)<7:
            seen={r[6] for r in candidates}
            for r in sorted(prefixes.get(key,{}).values(),key=roworder):
                if r[6] in seen:continue
                candidates.append(r)
                if len(candidates)==7:break
        if candidates:result[key]=candidates
    return result
def idorder(p):
    return p['rank'],-p['population'],p['id']
# Natural Earth supplies province labels only. GN and NBS identities remain distinct.
shards={p.name.split('.')[0]:[r for r in read(p) if r.get('kind')=='province'] for p in tiles.glob('*.places.json')}
towns=defaultdict(list)
nearby=defaultdict(list)
overview=[]
quick=[]
index=[defaultdict(list) for _ in range(256)]
hints=[defaultdict(dict) for _ in range(256)]
profiles=[{} for _ in range(512)]
stats=Counter()
seen=set()
roles='capital government regional prefecture city county district town local province region zone'.split()
ranks=Counter()
cn=China()
settlements=Settlements(cn)
reviews=Reviews()
notes=read(DATA/'notes.json')
metadata={}
for entry in read_tsv(DATA/'context.tsv'):
    gid=int(entry['id'])
    if gid in reviews.seats:
        reviews.check_context(entry)
        if not entry['region']:raise ValueError(f'Missing municipal region at {gid}')
    metadata[gid]=(entry['zone'],entry['region'],entry['county'],entry['type'])
if not reviews.seats.keys()<=metadata.keys():raise ValueError('Missing reviewed municipal context')
# Hand-reviewed corrections precede the administrative fields from GeoNames.
def context(gid,country,existing,original,label,role):
    zone,region,county,typ=metadata.get(gid,('','','',''))
    if country=='CN':
        zone='Asia/Shanghai'
    elif not zone:
        zone={'JP':'Asia/Tokyo','SG':'Asia/Singapore','HK':'Asia/Hong_Kong','MO':'Asia/Macau'}.get(country,'')
    reviewed_admin=(country,region,county) in reviews.admin
    region,county=reviews.administrative(country,region,county,original,label,role)
    if existing:
        # A verified parent may correct a misplaced GeoNames point. Never
        # append a translated county from a conflicting first-level region.
        if country in ('MY','ID') and region and region not in existing.split(' · '):
            county=''
        region=''
        # A reviewed street or former city in Japan has a full current
        # parent. GeoNames can retain the old district after a merger.
        if (country=='JP' and ' · ' in existing and role in ('local','district')) or (country in ('ID','MY') and not reviewed_admin) or county in existing.split(' · '):county=''
    return zone,region,county,typ

def put(keys,row):
    for key in sorted(set(map(normalize,keys))):
        if not key:continue
        index[bucket(key)][key].append(row)

for r in itertools.chain(read_tsv(catalogue),cn.additional()):
    gid=int(r['id'])
    reviewed=reviews.check(r)
    if gid in WITHHELD or settlements.consume(r):continue
    if gid>=SYNTHETIC:r=settlements.merge(r)
    x,y,pop,rank=float(r['lon']),float(r['lat']),int(r['population']),int(r['rank'])
    country,role,zh,english,original,source,code=(r[k] for k in ('country','role','zh','english','original','source','division'))
    extra=gid>=SYNTHETIC
    if not (gid>0 and gid not in seen and -180<=x<180 and -90<=y<90 and pop>=0 and 0<=rank<=11 and role in roles and re.fullmatch('[A-Z]{2}',country)):
        raise ValueError(f'Invalid identity, position, or hierarchy at {gid}')
    if extra:
        if not (code and gid==SYNTHETIC+int(code) and code in cn.extra and zh):raise ValueError(f'Unregistered supplement {gid}')
    elif not english.strip() or (not zh and re.search('[一-龥]',english)) or (not zh and source!='local') or (zh and not re.fullmatch(r'admin|review|native|metro|jp|naer:\d+',source)):
        raise ValueError(f'Unapproved label at {gid}')
    cn.record(r)
    seen.add(gid)
    stats['chinese']+=bool(zh)
    stats['divisionCodes']+=bool(code)
    ranks[rank]+=1
    label=zh or english
    zone,region,county,typ=context(gid,country,r['parent'],original,label,role)
    place_parent=r['parent']
    point=dict(name=label,lon=x,lat=y,population=pop,rank=rank,id=gid,role=role,country=country,local=original)
    if place_parent:point['parent']=place_parent
    if rank<=4 and role!='province':overview.append(point)
    if 4<rank<=6 and role in ('capital','government','regional','prefecture','city','county'):
        nearby[tile(x,y,20)].append([gid,label,country,y,x,rank,role,pop,original,place_parent])
    if rank<=8:shards.setdefault(tile(x,y,20),[]).append(point)
    else:
        meta=dict(role=role,country=country)
        if original and original!=label:meta['local']=original
        if place_parent:meta['parent']=place_parent
        towns[tile(x,y,10)].append([label,x,y,pop,rank,gid,meta])
    if source=='review' or country=='SG' or (country in ('MY','ID') and 101.4<=x<106.5 and -.9<=y<3.4):
        quick.append(point)
    # Profile shards are only fetched when a user enables city briefs and picks a place.
    note=notes.get(str(gid))
    if note and (len(note)!=3 or not note[2].startswith('https://')):raise ValueError('Invalid place source '+str(gid))
    evidence=cn.extra.get(code,{}) if extra else {}
    people=reviews.people.get(gid)
    fields=[label,original,country,place_parent,role,rank,pop,zone,region,county,code,
            cn.nbs.get(code,''),cn.links.get(code,''),source,evidence.get('ref',''),note,
            [reviewed['attested'],reviewed['source_url']] if reviewed and reviewed['attested'] else None,
            [people['scope'],people['credit'],people['source_url']] if people else None]
    while fields and not fields[-1]:fields.pop()
    profiles[gid%len(profiles)][gid]=fields
    if gid in SEARCH_EXCLUSIONS:continue
    terms=[label,english,original,*r['aliases'].split('|')]
    if code:terms.extend(cn.terms(code,label))
    if country=='CN' and code and len(code)==6 and label.endswith('县') and original:
        # A county entry may retain a seat's romanization, but never outrank
        # that town on an exact official township name.
        terms=[t for t in terms if not re.search('(乡|镇|街道)$',t) or t==label]
    row=[label,original,country,y,x,rank,gid,place_parent or region,role,pop]
    put(terms,row)
    if rank<=6 or source=='review':
        put_hint=[q for q in [label,english,original] if q]
        if code and code in cn.pinyin:put_hint.append(cn.pinyin[code]['short'])
        for key in set(map(normalize,put_hint)):
            if not key:continue
            start=1 if '\u3400'<=key[0]<='\u9fff' else 2
            for i in range(start,min(len(key),start+2)+1):
                prefix=key[:i]
                hints[bucket(prefix)][prefix][gid]=row
settlements.check({i:metadata[i][3] for i in settlements.review if i in metadata})
reviews.complete(seen)
if not set(map(int,notes))<=seen:raise ValueError('Orphan city brief')
# Unlocated records stay in the directory and are never assigned a parent coordinate.
for k,n in cn.nbs.items():
    if k in cn.anchors or k in GROUPS|WRAPPERS:continue
    role,rank=hierarchy(k,n)
    put((n,),[n,'','CN',None,None,11,SYNTHETIC+int(k),parent(cn.nbs,k),role,0])
overview.sort(key=idorder)
stats.update(cities=len(seen),overview=len(overview),local=sum(map(len,towns.values())))
out=ROOT/'src/client/city-overview.ts'
out.write_text('// Generated by scripts/city-populations.py from scripts/gazetteer\nimport type {CityPlace} from "../city-visibility";\nexport const cityOverview: (CityPlace & {id:number;local:string;country:string})[] = [\n'+''.join('  '+pack(p)+',\n' for p in overview)+'];\n',encoding='utf8',newline='\n')
for key,rows in shards.items():
    write(tiles/(key+'.places.json'),rows)
    if not (tiles/(key+'.json')).exists():write(tiles/(key+'.json'),dict(type='FeatureCollection',features=[]))
# Split dense 10-degree blocks into 2.5-degree pages. This keeps a short zoom
# from parsing the entire lower Yangtze, Tokyo region or eastern US.
dense={}
published={}
for key,rows in towns.items():
    if len(rows)<=1250:
        published[key]=rows
        continue
    pages=defaultdict(list)
    for row in rows:pages['d'+tile(row[1],row[2],2.5)].append(row)
    dense[key]=sorted(pages)
    published.update(pages)
for key,rows in published.items():write(tiles/'towns'/(key+'.json'),sorted(rows,key=lambda p:(p[4],-p[3],p[5])))
# A small, optional in-memory index for complete frequently used results.
# Reuse the exact same rows and ordering as the full index, including homonyms.
fast={}
region_labels={}
extra=[]
offsets={row['id']:i for i,row in enumerate(overview)}
primary=set(offsets)
verified=set(reviews.labels)|set(map(int,notes))
for i,part in enumerate(index):
    for matches in part.values():matches.sort(key=roworder)
    write(tiles/'search'/f'{i}.json',part)
    suggested=autocomplete(part,hints[i])
    write(tiles/'hints'/f'{i}.json',suggested)
    for term,hits in part.items():
        exact=hits[:16]
        menu=suggested.get(term,[])
        combined=exact+menu[len(exact):]
        if not (all(r[6] in primary for r in combined) or any(r[6] in verified for r in combined)):
            continue
        for r in combined:
            if r[6] in primary and r[7] and not overview[offsets[r[6]]].get('parent'):
                region_labels[offsets[r[6]]]=r[7]
            if r[6] not in offsets:
                offsets[r[6]]=len(offsets)
                extra.append(r)
        fast[term]=[len(exact),*(offsets[r[6]] for r in combined)]
for key,rows in nearby.items():write(tiles/'near'/f'{key}.json',rows)
for i,p in enumerate(profiles):write(tiles/'profiles'/f'{i}.json',p)
areas=cn.catalogue()
for k,rows in areas.items():write(tiles/'divisions'/f'{k}.json',rows)
write(tiles/'city-search.json',quick)
datafiles=[catalogue,*DATA.glob('*.tsv'),*DATA.glob('*.json')]
revision=version([*datafiles,Path(__file__),*HERE.glob('*.py')])[:16]
write(tiles/'priority.json',{'keys':fast,'extra':extra,'regions':region_labels,'size':len(overview),'revision':revision})
manifest=read(tiles/'index.json')
manifest.update(version='ionize-places-v4',revision=revision,tiles=sorted(shards),towns=sorted(published),dense=dense,near=sorted(nearby))
write(tiles/'index.json',manifest)
write(tiles/'divisions/index.json',dict(revision=revision,versions=editions,
    provinces={k:v['nbs'].get(k,v['mca'].get(k))[0] for k,v in areas.items()},counts=cn.metrics()))
info=read(tiles/'geonames-source.json')
info.update(source=f"IONIZE gazetteer · GeoNames · Natural Earth · NBS {editions['nbs']} · MCA {editions['mca']} · Wikidata · NAER 15211",editions={k:t["date"] for k,t in sources.items()},registry=hashlib.sha256(catalogue.read_bytes()).hexdigest(),revision=revision,ranks=dict(sorted(ranks.items())),china=cn.metrics(),profiles=len(seen),settlements=len(settlements.review),notes=len(notes),reviews=len(reviews.labels),jurisdictions=len(reviews.admin),**stats)
write(tiles/'geonames-source.json',info)
(ROOT/'src/client/city-version.ts').write_text("// Generated by scripts/city-populations.py\nexport const cityVersion='?v="+revision+"';\nexport const cityEditions="+pack(editions)+" as const;\n",encoding='utf8',newline='\n')
print(stats,cn.metrics())
