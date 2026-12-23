"""Compile distinct NBS and civil-affairs catalogues, never joining on a reused number alone."""
from collections import Counter,defaultdict
from .authorities import DATA, WIDTH, read_tsv, divisions, sha
import json, re

# NBS grouping records are searchable but are not settlements.
GROUPS={'1101','1201','3101','4190','4290','4690','5001','5002','6590'}
WRAPPERS={'441900','442000','460400','620201'}
SYNTHETIC=1_000_000_000
TYPES=['province','prefecture','county','town']
def town_name(s):
    return s.removesuffix('办事处') if s.endswith('街道办事处') else s
def shortened(s):
    return re.sub(r'街道办事处$|街道$|乡$|镇$|办事处$|地区$|区$|苏木$|县$|市$|省$','',s)
def lineage(catalogue,k):
    return [k[:i] for i in WIDTH[1:] if i<len(k) and k[:i] in catalogue and k[:i] not in GROUPS|WRAPPERS]
def parent(catalogue,k):
    return ' · '.join(catalogue[t] for t in lineage(catalogue,k))
def crosswalk(nbs,mca):
    """Exact name, level and parent only. Re-numbering is allowed only within a matched county."""
    # First verify all parents, even for same-code rows.
    links={}
    for length in (2,4,6):
        for k,n in nbs.items():
            if len(k)!=length or k in GROUPS|WRAPPERS or mca.get(k)!=n:continue
            if all(t in links for t in lineage(nbs,k)):links[k]=k
    reverse=defaultdict(list)
    names=Counter()
    for k,n in mca.items():
        if len(k)==9:reverse[k[:6],town_name(n)].append(k)
    for k,n in nbs.items():
        if len(k)==9:names[k[:6],town_name(n)]+=1
    for k,n in nbs.items():
        if len(k)!=9 or not all(t in links for t in lineage(nbs,k)):continue
        key=k[:6],town_name(n)
        matches=reverse[key]
        if len(matches)==names[key]==1:links[k]=matches[0]
    if len(set(links.values()))!=len(links):raise ValueError('Ambiguous NBS crosswalk')
    return links

def hierarchy(k,name):
    if len(k)==2:return 'province',3
    if len(k)==4:return ('prefecture',4) if name.endswith('市') else ('region',6)
    if len(k)==6:
        if int(k[4:]) in range(70,81):return 'zone',10
        if name.endswith('区'):return 'district',8
        if name.endswith('市'):return 'county',6
        return 'county',7
    if name.endswith('镇'):return 'town',9
    if name.endswith(('乡','街道','苏木','地区','街道办事处')):return 'town',10
    return 'zone',11

def display_name(k,n):
    if len(k) in (4,6) and n.endswith('市') and len(n)>2:return n[:-1]
    return town_name(n)
def aliases(k,nbs,pinyin,label):
    n=nbs[k]
    s=shortened(n)
    if s=='':s=n
    yield n
    if len(s)>1:yield s
    roman=pinyin.get(k)
    if roman and roman['name']==n:
        yield roman['full']
        if len(roman['short'])>=3:yield roman['short']
    if len(k)==2:return
    parents=lineage(nbs,k)
    if not parents:return
    direct=nbs[parents[-1]]
    yield direct+n
    if len(k)==9:
        yield shortened(direct)+n
        yield shortened(direct)+s
        yield ''.join(nbs[t] for t in parents)+n
    else:
        for t in parents:
            p=nbs[t]
            short=re.split('省|市|壮族|哈尼族|彝族|白族|傣族|自治区|特别行政区',p)[0]
            if len(short)>1:
                yield short+s
                yield short+label
                yield short+shortened(label)
                yield p+s
                yield p+label

class China:
    def __init__(self,directory=DATA):
        self.nbs=divisions('nbs',directory)
        self.mca=divisions('mca',directory)
        self.links=crosswalk(self.nbs,self.mca)
        self.reverse={v:k for k,v in self.links.items()}
        self.pinyin={r['code']:r for r in read_tsv(directory/'pinyin.tsv')}
        self.anchors={}
        self.extra={}
        wd=defaultdict(set)
        for r in read_tsv(directory/'wikidata.tsv'):
            wd[r['qid']].add((r['lon'],r['lat']))
        for r in read_tsv(directory/'locations.tsv'):
            k=r['code']
            if k in self.extra or k in GROUPS|WRAPPERS or self.nbs.get(k)!=r['name']:
                raise ValueError(f'Check CN location identity {k}')
            if not (72<float(r['lon'])<136 and 3<float(r['lat'])<55):
                raise ValueError(f'Outside CN coordinate range at {k}')
            src,ref=r['source'],r['ref']
            if src in ('wd','seat-wd'):
                if (r['lon'],r['lat']) not in wd[ref]:raise ValueError(f'Wikidata position changed, review {ref} at {k}')
            elif src not in ('gn','seat-gn','area') or not ref.isdecimal():
                raise ValueError(f'Missing CN evidence at {k}')
            self.extra[k]=r
        self.check_areas(directory)

    def check_areas(self,directory):
        manifest=json.loads((directory/'village-inputs.json').read_bytes())
        areas=directory/'village-review.tsv'
        if sha(areas.read_bytes().replace(b'\r\n',b'\n'))!=manifest['approved']:
            raise ValueError('Review village samples before updating the manifest')
        sources={r['file'] for r in manifest['files']}
        reviewed=set()
        for r in read_tsv(areas):
            k=r['code']
            assigned=self.extra.get(k,{})
            if k in reviewed or k in manifest['excluded'] or assigned.get('source')!='area' or any(
                r[c]!=assigned[c] for c in ('name','lon','lat')
            ) or r['samples']!=assigned['ref'] or set(r['source'].split('|'))-sources:
                raise ValueError(f'Check village sample identity {k}')
            reviewed.add(k)
            n,total,units,exact,matched=(int(r[c]) for c in ('samples','total','units','exact','matched'))
            span,dist=map(float,(r['span'],r['county_distance']))
            sparse=(not matched and k.startswith('61') and len(k)==9 and n>=6 and span<=25 and dist<=55)
            if (len(k) not in (6,9) or not 3<=n<=total<=n*5 or not 1<=units<=n or
                not 0<=exact<=matched<=n or (not sparse and (matched<3 or 2*matched<n)) or
                not 0<=span<=(30 if n<=4 else 65) or not 0<=dist<=200 or (n<5 and dist>100) or
                (len(k)==6 and (units<2 or n*3<total)) or (len(k)==9 and units!=1)):
                raise ValueError(f'Insufficient village samples at {k}')
    def record(self,r):
        k=r['division']
        if not k:return
        if r['country']!='CN' or k not in self.nbs or not r['zh'] or k in self.anchors or k in GROUPS|WRAPPERS:
            raise ValueError(f'Invalid or duplicate NBS assignment {k}')
        self.anchors[k]=[int(r['id']),float(r['lat']),float(r['lon']),int(r['rank'])]
    def additional(self):
        for k,r in self.extra.items():
            name=self.nbs[k]
            rank_type,rank=hierarchy(k,name)
            label=display_name(k,name)
            yield dict(id=str(SYNTHETIC+int(k)),country='CN',original='',english='',
                       zh=label,source=r['source'],division=k,parent=parent(self.nbs,k),
                       lon=r['lon'],lat=r['lat'],population='0',role=rank_type,rank=str(rank),aliases='')
    def terms(self,k,label):
        return aliases(k,self.nbs,self.pinyin,label)
    def catalogue(self):
        result={k:{'nbs':{},'mca':{}} for k in sorted(self.nbs.keys()|self.mca.keys()) if len(k)==2}
        for k,n in self.nbs.items():
            result[k[:2]]['nbs'][k]=[n,self.links.get(k,''),*self.anchors.get(k,[])]
        for k,n in self.mca.items():
            result[k[:2]]['mca'][k]=[n,self.reverse.get(k,'')]
        return result
    def metrics(self):
        return {name:{
            'nbs':sum(len(k)==size for k in self.nbs),
            'located':sum(len(k)==size for k in self.anchors),
            'mca':sum(len(k)==size for k in self.mca),
            'linked':sum(len(k)==size for k in self.links),
            'renumbered':sum(len(k)==size and k!=v for k,v in self.links.items())
            } for size,name in zip(WIDTH[1:],TYPES)}
