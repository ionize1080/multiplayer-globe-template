"""Validate, preview or apply a reviewed gazetteer source refresh. Never deploys."""
import argparse
import csv
import datetime as dt
import io
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import urllib.parse
import urllib.request
from collections import Counter

from . import context
from .authorities import (
    DATA, HERE, ROOT, WD_FIELDS, WD_QUERY, as_tsv, encode, parse_mca, parse_nbs,
    parse_wikidata, read_tsv, sha
)
from .china import China, SYNTHETIC
from .reviews import Reviews, WITHHELD
from .settlements import Settlements

WORK = ROOT / '.wrangler' / 'places-update'
REGISTRY = HERE / 'world.tsv'
OUTPUTS = {'nbs': 'nbs.tsv', 'mca': 'mca.tsv', 'wikidata': 'wikidata.tsv', 'geonames': 'context.tsv'}
REPOSITORIES = {'nbs': 'modood/Administrative-divisions-of-China', 'mca': 'dataxiv/data-district'}
SHAPE = 'id country original english zh source division parent lon lat population role rank aliases'.split()
ROLES = set('capital government regional prefecture city county district town local province region zone'.split())
NBS = {'provinces.json': 'provinces', 'cncity.json': 'cities', 'areas.json': 'areas', 'streets.json': 'streets'}
EDITABLE = {'pinyin.tsv','locations.tsv','village-review.tsv','village-inputs.json'}
LIMIT = 64 * 1024 * 1024


def serialized(obj):
    return (json.dumps(obj, ensure_ascii=False, sort_keys=True, indent=2) + '\n').encode()


def normalized(path):
    # A checkout using autocrlf has the same source identities.
    return path.read_bytes().replace(b'\r\n', b'\n')


def signature(directory=DATA, registry=REGISTRY):
    files = [registry, *sorted(directory.glob('*.tsv')), *sorted(directory.glob('*.json'))]
    return {p.name: sha(normalized(p)) for p in files}


def verify_digest(value, width=64):
    if not isinstance(value, str) or not re.fullmatch(f'[0-9a-f]{{{width}}}', value):
        raise ValueError(f'Expected a full {width}-digit lowercase hexadecimal digest')
    return value


def urls(key, info):
    if key in REPOSITORIES:
        rev = verify_digest(info['commit'], 40)
        year = info['year']
        if info['repository'] != REPOSITORIES[key] or not isinstance(year, int) or not 1990 <= year <= 2100:
            raise ValueError(f'Unexpected repository or edition for {key}')
        root = f'https://raw.githubusercontent.com/{REPOSITORIES[key]}/{rev}/'
        if key == 'nbs':
            return {name: root + f'dist/{field}.json' for name, field in NBS.items()}
        return {f'mo-{year}.txt': root + urllib.parse.quote(f'民政部/{year}/{year}.txt')}
    if key == 'wikidata':
        return {'wd-division.xml': 'https://query.wikidata.org/sparql?' +
                urllib.parse.urlencode({'query': WD_QUERY, 'format': 'xml'})}
    if key == 'geonames':
        return {n: 'https://download.geonames.org/export/dump/' + n
                for n in ('cities500.zip','admin1CodesASCII.txt','admin2Codes.txt')}
    raise ValueError('Unknown source')


def manifest(directory=DATA):
    meta = json.loads((directory / 'sources.json').read_bytes())
    if meta['schema'] != 1 or set(meta['sources']) != set(OUTPUTS):
        raise ValueError('Unexpected catalogue manifest')
    for key, name in OUTPUTS.items():
        info = meta['sources'][key]
        when = dt.date.fromisoformat(info['date'])
        if key in REPOSITORIES and when.year != info['year']:
            raise ValueError(f'Edition and reference date differ for {key}')
        if info['output'] != name or set(info['inputs']) != set(urls(key, info)):
            raise ValueError(f'Check source paths for {key}')
        for value in info['inputs'].values():
            verify_digest(value)
        if sha(normalized(directory / name)) != info['sha256']:
            raise ValueError(f'Checksum mismatch for {name}. Update via a reviewed proposal.')
    return meta


def check(directory=DATA, registry=REGISTRY):
    meta = manifest(directory)
    cn, reviews = China(directory), Reviews(directory)
    settlements=Settlements(cn,directory)
    if {k:r['name'] for k,r in cn.pinyin.items()} != cn.nbs:
        raise ValueError('Reconcile the pinyin table with the statistical edition before applying')
    seen = set()
    extra=context.supplements(directory)
    with registry.open(encoding='utf-8-sig', newline='') as f:
        rows = csv.DictReader(f, delimiter='\t')
        if rows.fieldnames != SHAPE:
            raise ValueError('Unexpected world.tsv header')
        for r in rows:
            i = int(r['id'])
            if (i in seen or not 0 < i < SYNTHETIC or None in r or None in r.values()
                or not -180 <= float(r['lon']) < 180 or not -90 <= float(r['lat']) <= 90
                or int(r['population']) < 0 or not 0 <= int(r['rank']) <= 11
                or r['role'] not in ROLES or not re.fullmatch('[A-Z]{2}', r['country'])
                or not r['english'].strip()):
                raise ValueError(f'Invalid or duplicate world location {i}')
            if r['zh']:
                if not re.fullmatch(r'admin|review|native|metro|jp|naer:\d+', r['source']):
                    raise ValueError(f'Check Chinese name source {i}')
            elif r['source'] != 'local' or re.search('[一-龥]', r['english']):
                raise ValueError(f'Check fallback name {i}')
            if r['id'] in extra and context.identity(r)!=context.identity(extra[r['id']]):
                raise ValueError(f'Recheck supplemental identity {i}')
            reviews.check(r)
            settlements.consume(r)
            cn.record(r)
            seen.add(i)
    reviews.complete(seen)
    if not set(map(int,extra))<=seen:raise ValueError('Orphaned supplemental context')
    if len(seen) < 200_000:
        raise ValueError('Incomplete world registry')
    contexts = set()
    kinds={}
    for r in read_tsv(directory / 'context.tsv'):
        i = int(r['id'])
        if i not in seen or i in contexts or not re.fullmatch(r'[A-Za-z0-9/+_-]*', r['zone']):
            raise ValueError(f'Invalid GeoNames context {i}')
        reviews.check_context(r)
        contexts.add(i)
        if i in settlements.review:kinds[i]=r['type']
    settlements.check(kinds)
    if not reviews.seats.keys()<=contexts:raise ValueError('Missing reviewed municipal context')
    if len(contexts) < .94 * len(seen):
        raise ValueError('Incomplete GeoNames contexts')
    for r in cn.additional():
        cn.record(r)
        seen.add(int(r['id']))
    for gid,r in reviewed_merges(directory).items():
        target=r['corrected']
        if int(gid) in seen or target not in cn.anchors or not cn.nbs[target].startswith(r['previous']):
            raise ValueError(f'Check surviving administrative identity for {gid} at {target}')
    seen.difference_update(settlements.review)
    for s, (note, credit, url) in json.loads((directory / 'notes.json').read_bytes()).items():
        if int(s) not in seen or not note or not credit or not re.fullmatch(r'https://[^\s]+',url):
            raise ValueError(f'Check city brief {s}')
    return dict(points=len(seen-set(WITHHELD)),settlements=len(settlements.review), reviews=len(reviews.labels), regions=len(reviews.admin),
                editions={k: v['date'] for k,v in meta['sources'].items()}, china=cn.metrics())


def fetch(url, destination):
    request = urllib.request.Request(url, headers={'User-Agent':'IONIZE-Geography/1.0 (+https://ionize.club/)'})
    with urllib.request.urlopen(request, timeout=120) as response:
        if response.status != 200 or not response.geturl().startswith('https://'):
            raise ValueError('Unexpected source response')
        raw = response.read(LIMIT+1)
    if len(raw) > LIMIT or not raw:
        raise ValueError(f'Unexpected snapshot size for {destination.name}')
    destination.write_bytes(raw)


def derive(key, paths, directory=DATA):
    raw = lambda name: paths[name].read_bytes()
    if key == 'nbs':
        return as_tsv(parse_nbs({field: raw(name) for name,field in NBS.items()}))
    if key == 'mca':
        return as_tsv(parse_mca(next(iter(paths.values())).read_bytes()))
    if key == 'wikidata':
        return encode(WD_FIELDS, parse_wikidata(raw('wd-division.xml')))
    if key == 'geonames':
        return context.extract(paths['cities500.zip'],raw('admin1CodesASCII.txt'),raw('admin2Codes.txt'),
                               directory=directory)
    raise ValueError('Unknown adapter')


def differences(old, new, key):
    """Ordered JSON records, including all candidate positions under each code."""
    def index(path):
        out = {}
        for row in read_tsv(path):
            out.setdefault(row[key], []).append(row)
        return out
    before, after = index(old), index(new)
    for ident in sorted(before.keys() | after.keys()):
        a,b = before.get(ident), after.get(ident)
        if a == b:
            continue
        kind = 'added' if a is None else 'removed' if b is None else 'changed'
        yield {'file': old.name, 'id': ident, 'kind': kind, 'before': a, 'after': b}


def reviewed_merges(directory):
    result={}
    for r in read_tsv(directory/'review-cn.tsv'):
        if r['action']!='merge':continue
        gid=r['id']
        if (gid in result or not r['original'] or not r['feature']
                or not r['corrected'] or not r['previous']):
            raise ValueError(f'Recheck merged identity {gid}')
        result[gid]=r
    return result


def suggestions(archive, registry=REGISTRY, directory=DATA):
    """Geonames edits are review hints only. Never replace reviewed names, ranks, or coordinates."""
    merges=reviewed_merges(directory)
    extra=context.supplements(directory)
    world={r['id']: (*context.identity(r),int(r['population']))
           for r in read_tsv(registry)}
    for f in context.places(archive):
        gid=f[0]
        before=world.pop(gid,None)
        after=(f[8],f[1],float(f[5]),float(f[4]),int(f[14] or '0'))
        if before is None and gid in merges:
            r=merges[gid]
            if after[:2]!=('CN',r['original']) or f[7]!=r['feature']:
                kind='identity'
            elif abs(float(r['lon'])-after[2])>.00001 or abs(float(r['lat'])-after[3])>.00001:
                kind='coordinates'
            else:
                kind='reviewed-merge'
            yield dict(id=gid,kind=kind,feature=f[7],division=r['corrected'],before=r,after=after)
            continue
        if before is None:
            # The feature code is a hint, not authority to promote a record.
            # Historical capitals can still be inhabited. Keep them separate.
            kind={'PPLG':'government-review','PPLH':'historical-place',
                  'PPLW':'destroyed-place','PPLQ':'abandoned-place',
                  'PPLCH':'former-capital'}.get(f[7],'outside-registry')
        elif before[:2]!=after[:2]:
            kind='identity'
        elif abs(before[2]-after[2])>.00001 or abs(before[3]-after[3])>.00001:
            kind='coordinates'
        elif gid in extra and (extra[gid]['type']!=f[7] or extra[gid]['zone']!=f[17]):
            kind='context'
        elif before[4]!=after[4]:
            kind='population'
        else:
            continue
        yield dict(id=gid,kind=kind,before=before,after=after,feature=f[7])
    for gid,values in sorted(world.items()):
        kind='outside-snapshot'
        if gid in extra:
            kind='supplement' if values[:4]==context.identity(extra[gid]) else 'identity'
        yield dict(id=gid,kind=kind,before=values,after=None)


def report(path, records):
    counts=Counter()
    with path.open('w', encoding='utf-8', newline='\n') as out:
        for r in records:
            counts[r['kind']]+=1
            out.write(json.dumps(r,ensure_ascii=False,separators=(',',':')) + '\n')
    return {'counts':dict(counts),'sha256':sha(path.read_bytes())}


def source_files(cache, stage, key, info, pinned):
    paths={}
    for name,url in urls(key,info).items():
        if cache:
            path=cache/name
            if not path.is_file() or path.stat().st_size>LIMIT:
                raise ValueError(f'Missing or oversized offline input {name}')
        else:
            path=stage/name
            fetch(url,path)
        digest=sha(path.read_bytes())
        if pinned and info['inputs'].get(name)!=digest:
            raise ValueError(f'Changed input at a pinned revision: {name}')
        paths[name]=path
    info['inputs']={k:sha(p.read_bytes()) for k,p in paths.items()}
    return paths


def stage(args):
    base=signature()
    meta=manifest()
    WORK.mkdir(exist_ok=True,parents=True)
    root=Path(tempfile.mkdtemp(prefix='preview-',dir=WORK))
    candidate=root/'data'
    candidate.mkdir()
    print('Preview:',root,flush=True)
    for filename in base:
        if filename!=REGISTRY.name:
            shutil.copyfile(DATA/filename,candidate/filename)
    if args.edits:
        for name in EDITABLE:
            if (args.edits/name).is_file():
                shutil.copyfile(args.edits/name,candidate/name)
    tables=[]
    reports={}
    for key in sorted(set(args.stage)):
        info=meta['sources'][key]
        pinned=False
        original=info['inputs'].copy()
        if key in REPOSITORIES:
            revision=getattr(args,key+'_commit')
            edition=getattr(args,key+'_date')
            if bool(revision)!=bool(edition):
                raise ValueError(f'Provide both --{key}-commit and --{key}-date')
            pinned=not revision or revision==info['commit']
            if revision:
                if pinned and info['date']!=edition:
                    raise ValueError('Cannot relabel an existing revision')
                info.update(commit=verify_digest(revision,40),date=edition,
                            year=dt.date.fromisoformat(edition).year)
        files=source_files(args.cache,root,key,info,pinned)
        if key not in REPOSITORIES and original!=info['inputs']:
            if args.cache and not args.snapshot_date:
                raise ValueError('Provide --snapshot-date for a new offline snapshot')
            info['date']=args.snapshot_date or dt.datetime.now(dt.timezone.utc).date().isoformat()
        name=OUTPUTS[key]
        payload=derive(key,files,candidate)
        info['sha256']=sha(payload)
        (candidate/name).write_bytes(payload)
        tables.append((name,'id' if key=='geonames' else 'code'))
        if key=='geonames':
            reports['world-review.jsonl']=report(root/'world-review.jsonl',suggestions(files['cities500.zip'],directory=candidate))
        print('Staged',key,info['date'],flush=True)
    (candidate/'sources.json').write_bytes(serialized(meta))
    for name in sorted(EDITABLE):
        if name.endswith('.tsv'):
            tables.append((name,'code'))
    after=signature(candidate)
    reports['changes.jsonl']=report(root/'changes.jsonl',
        (change for name,k in tables if base[name]!=after[name]
         for change in differences(DATA/name,candidate/name,k)))
    for name,result in reports.items():
        print(name,result['counts'],flush=True)
    metrics=check(candidate)
    if base!=signature():
        raise ValueError('Local data changed while staging. Run preview again.')
    plan={'schema':1,'base':base,'proposed':after,'reports':reports,'metrics':metrics}
    raw=serialized(plan)
    token=sha(raw)
    (root/'plan.json').write_bytes(raw)
    target=WORK/token
    if target.exists():
        # Same proposal is safe to reuse only if still byte-identical.
        read_plan(token)
        if root.resolve().parent!=WORK.resolve() or not root.name.startswith('preview-'):
            raise ValueError('Unexpected preview directory')
        shutil.rmtree(root)
    else:
        root.rename(target)
    print('Review:',target)
    print('Changed:',', '.join(n for n in after if after[n]!=base[n]) or 'none')
    print('Review ID:',token)
    return token


def read_plan(token):
    root=WORK/verify_digest(token)
    raw=(root/'plan.json').read_bytes()
    if sha(raw)!=token:
        raise ValueError('The reviewed plan has changed')
    plan=json.loads(raw)
    if plan['schema']!=1 or plan['base']!=signature():
        raise ValueError('The local catalogue changed. Stage the new inputs again.')
    if set(plan['reports'])-{'changes.jsonl','world-review.jsonl'} or 'changes.jsonl' not in plan['reports']:
        raise ValueError('Unexpected report')
    for name,item in plan['reports'].items():
        if sha((root/name).read_bytes())!=item['sha256']:
            raise ValueError('The review report has changed')
    if plan['proposed']!=signature(root/'data') or set(plan['proposed'])!=set(plan['base']):
        raise ValueError('The staged files have changed')
    permitted=set(OUTPUTS.values())|EDITABLE|{'sources.json'}
    changes=[n for n,h in plan['proposed'].items() if h!=plan['base'][n]]
    if not set(changes)<=permitted:
        raise ValueError('Unexpected output. The main registry cannot be overwritten.')
    return root,plan,changes


def write_atomic(path,payload):
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        temp=Path(f.name)
        f.write(payload)
        f.flush()
        os.fsync(f.fileno())
    try:
        os.replace(temp,path)
    finally:
        temp.unlink(missing_ok=True)


def apply(token):
    root,plan,changes=read_plan(token)
    if check(root/'data')!=plan['metrics']:
        raise ValueError('Revalidation failed')
    if not changes:
        print('No changes to apply.')
        return
    # Read into memory once so the bytes being published are the verified ones.
    payloads={n:normalized(root/'data'/n) for n in changes}
    if any(sha(b)!=plan['proposed'][n] for n,b in payloads.items()) or signature()!=plan['base']:
        raise ValueError('The proposal or local catalogue has changed since review')
    backup=Path(tempfile.mkdtemp(prefix='backup-',dir=WORK))
    for name in changes:
        shutil.copyfile(DATA/name,backup/name)
    applied=[]
    print('Backup:',backup)
    try:
        for name in sorted(changes,key=lambda n:n=='sources.json'):
            if sha(normalized(DATA/name))!=plan['base'][name]:
                raise ValueError(f'Concurrent edit: {name}')
            write_atomic(DATA/name,payloads[name])
            applied.append(name)
        if signature()!=plan['proposed']:
            raise ValueError('The catalogue changed while applying')
    except BaseException:
        for name in reversed(applied):
            if sha(normalized(DATA/name))==plan['proposed'][name]:
                write_atomic(DATA/name,(backup/name).read_bytes())
        raise
    print('Applied locally. Rebuild and test the map before release.')


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    mode=ap.add_mutually_exclusive_group(required=True)
    mode.add_argument('--check',action='store_true',help='run offline identity and integrity checks')
    mode.add_argument('--stage',nargs='+',choices=OUTPUTS,help='prepare a preview without editing source data')
    mode.add_argument('--apply',metavar='REVIEW_ID',help='apply a previously reviewed local proposal')
    ap.add_argument('--cache',type=Path,help='use files in this folder without network access')
    ap.add_argument('--snapshot-date',help='date of new offline geonames or wikidata input (YYYY-MM-DD)')
    ap.add_argument('--edits',type=Path,help='folder of reviewed position or pinyin tables for the new edition')
    for key in REPOSITORIES:
        ap.add_argument('--'+key+'-commit',help='full Git revision of a new edition')
        ap.add_argument('--'+key+'-date',help='edition reference date (YYYY-MM-DD)')
    args=ap.parse_args()
    if args.check:
        print(serialized(check()).decode().strip())
    elif args.stage:
        stage(args)
    else:
        apply(args.apply)


if __name__=='__main__':
    main()
