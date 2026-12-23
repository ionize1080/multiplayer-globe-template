"""Source adapters for independent, versioned division namespaces. Python 3.10+."""
from pathlib import Path
from collections import Counter, defaultdict
from xml.etree import ElementTree as ET
import csv, io, json, hashlib, re, math

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
DATA=HERE/'data'
LEVEL={2:'province',4:'prefecture',6:'county',9:'township'}
WIDTH=(0,2,4,6,9)
SOURCES=('nbs','mca')
MINIMUM={2:31,4:300,6:2700,9:36000}
FIELDS='code name'.split()
WD_FIELDS='code name lon lat qid'.split()
WD_QUERY='''SELECT ?place ?code ?geo ?name WHERE {
 ?place wdt:P442 ?code ; wdt:P625 ?geo .
 OPTIONAL { ?place rdfs:label ?name . FILTER(lang(?name) = "zh") }
}'''
def sha(raw):
    return hashlib.sha256(raw).hexdigest()
def level(code):
    return LEVEL[len(code)]
def nbs_parent(code):
    return code[:{2:0,4:2,6:4,9:6}[len(code)]]
def check_label(label):
    if not label.strip() or len(label)>150 or not re.search(r'[\u3400-\u9fff]',label) or re.search(r'[\x00-\x1f<>]',label):
        raise ValueError(f'Invalid administrative name {label!r}')
    return label.strip()
def validate(source,rows):
    counts=Counter(len(k) for k in rows)
    for width,m in MINIMUM.items():
        if counts[width]<m:raise ValueError(f'Incomplete {source} {LEVEL[width]} ({counts[width]})')
    for code,name in rows.items():
        if not re.fullmatch(r'[1-9][0-9]+',code) or len(code) not in LEVEL:raise ValueError(f'Invalid {source} code {code!r}')
        check_label(name)
        parent=nbs_parent(code)
        if parent and parent not in rows:
            # MCA omits the statistical intermediate groups of directly governed areas.
            if source=='mca' and ((len(code)==6 and code[:2] in rows) or (len(code)==9 and code[4:6]=='00' and code[:4] in rows)):continue
            raise ValueError(f'Orphan {source} {code} ({parent})')
    return rows
def parse_nbs(files):
    rows={}
    for i,key in enumerate(['provinces','cities','areas','streets']):
        for r in json.loads(files[key]):
            code=r['code']
            if len(code)!=WIDTH[i+1] or code in rows:raise ValueError(f'Duplicate or invalid NBS code {code}')
            for j,field in enumerate(['provinceCode','cityCode','areaCode'][:i]):
                if r[field]!=code[:WIDTH[j+1]]:raise ValueError(f'Bad NBS lineage {code} {field}')
            rows[code]=check_label(r['name'])
    return validate('nbs',rows)
def parse_mca(raw):
    rows={}
    for r in csv.DictReader(io.StringIO(raw.decode('utf-8-sig')),delimiter='\t'):
        level=int(r['level'])
        if not level:continue
        code=r['code'].strip()
        if len(code)==9 and level<4 and not code[WIDTH[level]:].strip('0'):
            code=code[:WIDTH[level]]
        if len(code)!=WIDTH[level] or (code in rows and rows[code]!=r['name']):
            raise ValueError(f'Conflicting MCA record {code}')
        rows[code]=check_label(r['name'])
    return validate('mca',rows)
def parse_wikidata(raw):
    """Wikidata P442 is evidence about a location, never the authority for its name."""
    found=set()
    for _,a in ET.iterparse(io.BytesIO(raw),events=['end']):
        if not a.tag.endswith('}result'):continue
        r={c.attrib['name']:c[0].text or '' for c in a}
        a.clear()
        name=r.get('name','').strip()
        qid=r['place'].split('/')[-1]
        code=''.join(r['code'].split())
        if len(code)==12 and code.endswith('000'):code=code[:9]
        if len(code)==6 and code.endswith('00'):code=code[:2] if code.endswith('0000') else code[:4]
        if not re.fullmatch(r'Q[0-9]+',qid) or not code.isascii() or not code.isdigit() or len(code) not in LEVEL:continue
        if not re.search('[一-龥]',name) or any(c in name for c in '\t\n\r<>'):continue
        if not re.fullmatch(r'Point\([-\d.]+ [-\d.]+\)',r['geo']):continue
        lon,lat=map(float,r['geo'][6:-1].split())
        if not 72<lon<136 or not 3<lat<55:continue
        found.add((code,name,round(lon,6),round(lat,6),qid))
    if len(found)<35000:raise ValueError('Incomplete coordinates response')
    return sorted(found)
def encode(fields,rows):
    out=io.StringIO(newline='')
    w=csv.writer(out,delimiter='\t',lineterminator='\n')
    w.writerow(fields)
    w.writerows(rows)
    return out.getvalue().encode()
def as_tsv(rows):
    return encode(FIELDS,sorted(rows.items()))
def read_tsv(p):
    with p.open(encoding='utf-8-sig',newline='') as f:
        yield from csv.DictReader(f,delimiter='\t')
def divisions(source,directory=DATA):
    return validate(source,{r['code']:r['name'] for r in read_tsv(directory/(source+'.tsv'))})
def km(x,y,a,b):
    return math.hypot((x-a)*math.cos(math.radians((y+b)/2)),y-b)*111.195
