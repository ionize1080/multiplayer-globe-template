"""Build the local GBIF species labels. Python 3.10+, Node 22.18+.
Provide backbone.zip and inat.dwca.zip in .wrangler (see data/atlas-attribution.html).
Only taxonomy fields are read. No observation or contributor data is copied.
"""
import argparse, csv, io, re, json, hashlib, subprocess, tempfile
from pathlib import Path
from zipfile import ZipFile
from collections import defaultdict

ROOT=Path(__file__).resolve().parents[1]
def csv_rows(z,name):
    with z.open(name) as raw:
        yield from csv.reader(io.TextIOWrapper(raw,encoding='utf-8-sig',newline=''))
def labels(nat):
    chinese=defaultdict(set)
    for row in csv_rows(nat,'VernacularNames-chinese-simplified.csv'):
        if len(row)>2 and row[2]=='zh-CN' and valid(row[1]):chinese[row[0]].add(row[1].strip())
    by_species={}
    for row in csv_rows(nat,'taxa.csv'):
        if len(row)<15 or row[14]!='species' or row[0] not in chinese:continue
        key=(row[4],row[5],row[13])
        # Don't choose between several different common names or ambiguous homonyms.
        names=chinese.pop(row[0])
        by_species[key]=names.pop() if len(names)==1 and key not in by_species else ''
    return by_species
def valid(name):
    return re.search(r'[\u3400-\u9fff]',name) and len(name)<70 and not re.search(r'[\t\n\r]',name)
def species(backbone,nat_names):
    vernacular=defaultdict(set)
    with backbone.open('VernacularName.tsv') as f:
        for line in f:
            r=line.split(b'\t',3)
            if len(r)>2 and r[2]==b'zh':
                name=r[1].decode().strip()
                if valid(name):vernacular[r[0]].add(name)
    with backbone.open('Taxon.tsv') as f:
        for line in f:
            r=line.rstrip(b'\r\n').split(b'\t')
            if len(r)<23 or r[11]!=b'species' or r[14]!=b'accepted' or r[17] not in (b'Animalia',b'Plantae') or not r[0].isdigit():continue
            scientific=r[7].decode()
            if not scientific or len(scientific)>160:continue
            kingdom,phylum,cl,order,family=[t.decode() for t in r[17:22]]
            gb=vernacular.get(r[0])
            cn=next(iter(gb)) if gb and len(gb)==1 else nat_names.get((kingdom,phylum,scientific),'')
            # Commonly observed vertebrates also get a local name when only their
            # scientific name is available. The rest use a bounded online fallback.
            if cn or phylum=='Chordata':
                yield (int(r[0]),scientific,cn,kingdom,phylum,cl,order,family)
def describe(path):
    with ZipFile(path) as z:
        date=re.search(r'<pubDate>(.*?)</pubDate>',z.read('eml.xml').decode())
    digest=hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda:f.read(1<<20),b''):digest.update(block)
    return {'published':date.group(1) if date else '', 'sha256':digest.hexdigest()}
def main():
    options=argparse.ArgumentParser(description=__doc__)
    options.add_argument('--cache',type=Path,default=ROOT/'.wrangler')
    args=options.parse_args()
    backbone=args.cache/'backbone.zip'
    inat=args.cache/'inat.dwca.zip'
    with ZipFile(inat) as nat:names=labels(nat)
    print('Chinese taxa with one accepted label',sum(bool(x) for x in names.values()),flush=True)
    with ZipFile(backbone) as gb:rows=sorted(species(gb,names))
    if len(rows)<70000 or not any(r[1]=='Motacilla alba' and r[2] for r in rows):
        raise ValueError('Missing scientific or common names in source files')
    with tempfile.TemporaryDirectory(dir=args.cache) as tmp:
        data=Path(tmp)/'species.json'
        data.write_text(json.dumps({'rows':rows,'gbif':describe(backbone),'inat':describe(inat)},ensure_ascii=False),encoding='utf8')
        subprocess.run(['node','scripts/pack-species.mjs',str(data)],cwd=ROOT,check=True)
if __name__=='__main__':main()
