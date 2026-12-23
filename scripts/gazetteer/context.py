"""Rebuild the global context table from a single GeoNames snapshot.

Keeps stable IDs in the curated gazetteer. A GeoNames record edit date is not a
population census date, so the UI deliberately doesn't present it as one.
"""
from pathlib import Path
import io, zipfile, re
from .authorities import DATA, HERE, read_tsv, encode

HEADER = ['id','zone','region','county','type','updated']
def names(data):
    return {r[0]:r[1] for line in data.decode('utf-8-sig').splitlines() if line
            for r in [line.split('\t')] if len(r)>=2}
def places(archive):
    with zipfile.ZipFile(archive) as f:
        if f.getinfo('cities500.txt').file_size>256*1024*1024:raise ValueError('Unexpected cities500 file size')
        with f.open('cities500.txt') as raw:
            for line in io.TextIOWrapper(raw, encoding='utf8'):
                row=line.rstrip('\r\n').split('\t')
                if len(row)!=19 or not row[0].isdigit():
                    raise ValueError('Unexpected cities500 record')
                yield row
def supplements(directory=DATA):
    result={}
    for r in read_tsv(directory/'context-supplement.tsv'):
        if r['id'] in result:raise ValueError(f"Duplicate supplemental context {r['id']}")
        result[r['id']]=r
    return result

def identity(row):
    return row['country'],row['original'],float(row['lon']),float(row['lat'])

def extract(archive, admin1, admin2, registry=HERE/'world.tsv',directory=DATA):
    countries={}
    extra=supplements(directory)
    for r in read_tsv(registry):
        gid=r['id']
        countries[gid]=r['country']
        if gid in extra and identity(extra[gid])!=identity(r):
            raise ValueError(f'Recheck supplemental identity {gid}')
    if extra.keys()-countries.keys():raise ValueError('Orphaned supplemental context')
    provinces, counties = names(admin1),names(admin2)
    if len(provinces)<3000 or len(counties)<30000:
        raise ValueError('Incomplete GeoNames administration tables')
    local={r['code']:r['name'] for r in read_tsv(directory/'region-names.tsv')}
    records={}
    for f in places(archive):
        gid,country=f[0],f[8]
        if countries.get(gid)!=country:continue
        key=country+'.'+f[10]
        region=local.get(key,provinces.get(key,''))
        county=counties.get(key+'.'+f[11],'')
        if region==f[1] or country in ('CN','HK','SG','MO'):region=''
        if county in (f[1],region) or country in ('CN','HK','SG','MO'):county=''
        if not re.fullmatch(r'[A-Za-z0-9/+_-]*',f[17]):raise ValueError('Invalid time zone')
        if gid in records:raise ValueError('Duplicate GeoNames id')
        records[gid]=[gid,f[17],region,county,f[7],f[18]]
    # Small places and reviewed municipal seats represented by ADM codes.
    # A future cities500 change must flag any changed identity for review.
    for gid,r in extra.items():
        records.setdefault(gid,[r[f] for f in HEADER])
    if len(records)<.94*len(countries):raise ValueError('Incomplete GeoNames snapshot')
    return encode(HEADER,(records[k] for k in sorted(records,key=int)))
