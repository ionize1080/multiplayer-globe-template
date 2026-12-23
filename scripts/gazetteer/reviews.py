"""Traceable label and hierarchy overrides. Do not match on romanization alone."""
import re
import unicodedata
from urllib.parse import urlsplit
from .authorities import DATA, read_tsv

# Unresolved duplicate of Fujimino, placed inside Kawagoe. Keep the upstream
# record for review. The municipal seat (11611220) is on the correct side.
WITHHELD = {
    6822159: ('JP','Fujimino'),
    # Shanghai. These two duplicates lie within 60 m of the same namesake.
    7525002: ('CN','Shaochang Zhen'),  # 邵厂, 1895856 under 四团镇
    7525003: ('CN','Shuyuan Zhen'),    # 书院镇, 1794310 (NBS 310115142)
}
SEARCH_EXCLUSIONS = {9931406,1791621,1815463}

def verified_rows(directory, name):
    for r in read_tsv(directory/name):
        url=urlsplit(r['source_url'])
        if url.scheme!='https' or not url.hostname or url.username or url.password:
            raise ValueError(f'Invalid source for {r["original"]}')
        if r['zh'] and not re.search(r'[\u3400-\u9fff]',r['zh']):
            raise ValueError(f'Expected a Chinese label for {r["original"]}')
        yield r

class Reviews:
    def __init__(self,directory=DATA):
        self.labels={}
        self.admin={}
        self.seats={}
        self.people={}
        for r in verified_rows(directory,'name-reviews.tsv'):
            gid=int(r['id'])
            if gid in self.labels or gid in WITHHELD:raise ValueError(f'Duplicate or withheld id {gid}')
            self.labels[gid]=r
        for r in verified_rows(directory,'population-reviews.tsv'):
            gid=int(r['id'])
            label=self.labels.get(gid)
            if gid in self.people or not label or any(r[f]!=label[f] for f in ('country','zh','original')):
                raise ValueError(f'Recheck population identity {gid}')
            if not re.fullmatch(r'[1-9][0-9]{0,8}',r['population']) or not r['scope'] or not r['credit']:
                raise ValueError(f'Invalid population review {gid}')
            self.people[gid]=r
        for r in verified_rows(directory,'admin-reviews.tsv'):
            key=(r['country'],r['region'],r['original'])
            if key in self.admin:raise ValueError(f'Duplicate jurisdiction {key}')
            self.admin[key]=r['zh']

        # A municipality may have no unique populated-place record in
        # cities500. Link its ADM ID to the seat while preserving the census
        # reference separately from the reviewed Chinese name.
        codes=set()
        for r in verified_rows(directory,'municipal-seats.tsv'):
            gid=int(r['id'])
            code=(r['country'],r['municipality'])
            if gid in self.seats or gid not in self.labels or code in codes:
                raise ValueError(f'Check municipal identity {gid}')
            if r['country']!='JP' or not re.fullmatch(r'[0-9]{5}',r['municipality']) or r['type'] not in ('ADM2','ADM3'):
                raise ValueError(f'Invalid Japanese municipality {gid}')
            codes.add(code)
            self.seats[gid]=r

    def check_context(self,record):
        gid=int(record['id'])
        seat=self.seats.get(gid)
        if seat and (seat['type']!=record['type'] or record['zone']!='Asia/Tokyo' or seat['updated']!=record['updated']):
            raise ValueError(f'Review changed municipal context at {gid}')

    def check(self, item):
        gid=int(item['id'])
        verified=self.labels.get(gid)
        if (item.get('country')=='CN' and item.get('role')=='local'
                and not item.get('division') and item.get('zh')
                and item['zh']+'市' in item['aliases'].split('|')):
            raise ValueError(f'Invented city alias for locality {gid}')
        if gid in WITHHELD and (item['country'],item['original'])!=WITHHELD[gid]:
            raise ValueError(f'Recheck withheld identity {gid}')
        if verified:
            for field in ('country','original','lat','lon','zh','parent','role','rank','aliases'):
                if verified[field]!=item[field]:
                    raise ValueError(f'Changed reviewed {field} at {gid}. Check the identity and update name-reviews.tsv.')
        if gid in self.people and self.people[gid]['population']!=item['population']:
            raise ValueError(f'Changed reviewed population for {gid}')
        if gid in self.seats:
            seat=self.seats[gid]
            fields=('country','original','zh','lat','lon','population')
            if any(seat[f]!=item[f] for f in fields):
                raise ValueError(f'Changed municipal seat at {gid}, check municipal-seats.tsv')
        return verified

    def administrative(self,country,region,county,original,label,role):
        key=(country,region,county)
        region=self.admin.get((country,'',region),region)
        county=self.admin.get(key,county)
        if country=='JP' and role in ('prefecture','city','regional'):
            def norm(s):
                return re.sub('[^a-z]','',unicodedata.normalize('NFKD',s.lower()))
            # GeoNames labels the municipality twice for many Japanese cities.
            if norm(county)==norm(original)+'shi' or (county=='Gotenba Shi' and original=='Gotemba'):
                county=''
        if country=='VN' and county==label+'市':county=''
        if county in (label,region):county=''
        return region,county

    def complete(self,seen):
        missing=self.labels.keys()-seen
        if missing:raise ValueError(f'Unmatched label reviews {sorted(missing)[:8]}')
