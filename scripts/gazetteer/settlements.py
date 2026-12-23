"""Collapse explicitly reviewed GeoNames aliases onto existing NBS township points."""
import re

from .authorities import DATA, read_tsv, km
from .china import town_name

DIRECT = {'50':'33','31':'23','12':'28','11':'22'}


class Settlements:
    def __init__(self, china, directory=DATA):
        self.review = {}
        self.matched = {}
        codes = set()
        for row in read_tsv(directory/'settlement-links.tsv'):
            code, gid = row['code'], int(row['id'])
            if (len(code) != 9 or code in codes or gid in self.review or code not in china.extra
                    or row['name'] != china.nbs[code]):
                raise ValueError(f'Check duplicated township {code}')
            if row['admin2'] != code[:4] and row['admin1'] != DIRECT.get(code[:2]):
                raise ValueError(f'Check prefecture identity {gid}')
            roman = re.sub('[^a-z]','',row['original'].lower())
            names = china.pinyin[code]
            if not roman or roman not in (names['full'], names['short']):
                raise ValueError(f'Check romanized township {gid}')
            location = china.extra[code]
            distance = km(float(row['lon']),float(row['lat']),float(location['lon']),float(location['lat']))
            label = town_name(row['name'])
            short = re.sub('(乡|镇|街道|地区|苏木)$','',label)
            supported = bool({label,short,row['name']} & set(row['alternate'].split('|')))
            if (row['type'] not in ('PPLA4','PPL') or distance > (1.5 if row['type']=='PPLA4' else 1.25)
                    or row['alternate'] and not supported
                    or row['type']=='PPL' and not supported and code[:2] not in ('53','51')):
                raise ValueError(f'Check township evidence {gid}')
            self.review[gid] = row
            codes.add(code)

    def consume(self, row):
        gid = int(row['id'])
        expected = self.review.get(gid)
        if not expected:
            return False
        if (row['country'] != 'CN' or row['source'] != 'local' or row['zh'] or row['division'] or row['aliases']
                or any(row[k]!=expected[k] for k in ('original','lon','lat'))):
            raise ValueError(f'Review settlement identity again at {gid}')
        self.matched[expected['code']] = row
        return True

    def check(self, kinds):
        if len(self.matched) != len(self.review) or any(
            kinds.get(i) != row['type'] for i,row in self.review.items()
        ):
            raise ValueError('Unmatched or reclassified GeoNames township')

    def merge(self, row):
        alias = self.matched.get(row['division'])
        if alias:
            # Preserve the administrative anchor, display rank and evidence.
            # Reuse the original spelling for search, never as a second pin.
            row = {**row,'original':alias['original'],'english':alias['english'],'population':alias['population']}
        return row
