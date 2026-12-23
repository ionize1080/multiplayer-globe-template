"""Gazetteer checks use local deterministic fixtures and the tracked reference tables."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.gazetteer import sync, fetch_villages, villages
from scripts.gazetteer.authorities import DATA, read_tsv, sha, check_label, parse_nbs
from scripts.gazetteer.china import China, crosswalk, hierarchy, GROUPS, WRAPPERS
from scripts.gazetteer.reviews import Reviews
from scripts.gazetteer.settlements import Settlements, reviewed_short_name


class Catalogue(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cn = China()

    def test_reused_town_codes_have_distinct_names_and_links(self):
        self.assertEqual(self.cn.nbs['532524101'], '临安镇')
        self.assertEqual(self.cn.mca['532524101'], '官厅镇')
        self.assertEqual(self.cn.links['532524101'], '532524100')
        self.assertEqual(self.cn.reverse['532524101'], '532524102')
        self.assertEqual(self.cn.nbs['532524'], '建水县')
        self.assertFalse((GROUPS | WRAPPERS) & self.cn.links.keys())

    def test_same_name_does_not_override_inconsistent_parents(self):
        code = '532524101'
        base = {'53':'云南省','5325':'红河州','532524':'建水县',code:'临安镇'}
        for destination in [{**base,'5325':'其他州'}, {**base,'532524':'同名县'},
                            {**base,'532524102':'临安镇'}]:
            self.assertNotIn(code, crosswalk(base, destination))
        self.assertLess(hierarchy('532524','建水县')[1], hierarchy(code,'临安镇')[1])

    def test_bad_labels_and_malformed_lineage_are_rejected(self):
        for label in [' ', 'county', '<县>', '区\n名']:
            with self.assertRaises(ValueError):
                check_label(label)
        with self.assertRaisesRegex(ValueError, 'Bad NBS lineage'):
            parse_nbs({'provinces':'[]', 'cities':'[{"code":"5325","name":"红河州","provinceCode":"51"}]'})

    def test_review_group_depends_on_source_feature_not_on_population(self):
        with tempfile.TemporaryDirectory() as path:
            source=Path(path)/'unmatched.tsv'
            source.write_text('id\tcountry\toriginal\tlon\tlat\tpopulation\n',encoding='utf8')
            def record(i,feature):
                f=['']*19
                f[0]=str(i);f[1]='Unmatched';f[4]='1';f[5]='2'
                f[7]=feature;f[8]='SG';f[14]='250000'
                return f
            types=['PPLG','PPLH','PPLQ','PPLW','PPLCH','PPLA2']
            with patch.object(sync.context,'places',return_value=[record(i,t) for i,t in enumerate(types,1)]):
                rows=list(sync.suggestions('test',source))
            self.assertEqual([r['feature']for r in rows],types)
            self.assertEqual([r['kind']for r in rows],['government-review','historical-place',
                'abandoned-place','destroyed-place','former-capital','outside-registry'])

    def test_reviewed_merges_reopen_when_identity_or_feature_changes(self):
        with tempfile.TemporaryDirectory() as path:
            source=Path(path)/'fixture.tsv'
            source.write_text('id\tcountry\toriginal\tlon\tlat\tpopulation\n'
                '10156315\tCN\tYangjiadi\t102.686\t25.0103\t0\n',encoding='utf8')
            def record(name='Tongchuanshi',country='CN',place_type='PPL',lat='35.07474'):
                f=['']*19
                f[0]='1795196';f[1]=name;f[4]=lat;f[5]='109.08495'
                f[7]=place_type;f[8]=country;f[14]='223603'
                return f
            for label,item in [('reviewed-merge',record()),('identity',record('Other')),
                    ('identity',record(country='JP')),('identity',record(place_type='PPLG')),
                    ('coordinates',record(lat='35.075'))]:
                with self.subTest(label=label), patch.object(sync.context,'places',return_value=[item]):
                    result,local=list(sync.suggestions('test',source))
                    self.assertEqual((result['kind'],result['division']),(label,'6102'))
                    self.assertEqual((local['kind'],local['id']),('supplement','10156315'))
            source.write_text(source.read_text(encoding='utf8').replace('Yangjiadi','Other'),encoding='utf8')
            with patch.object(sync.context,'places',return_value=[]):
                self.assertEqual(next(sync.suggestions('test',source))['kind'],'identity')

    def test_no_invented_city_alias_for_a_locality(self):
        reviews=Reviews()
        for gid in (10156315,8540500):
            item=reviews.labels[gid]
            self.assertEqual(item['role'],'local')
            with self.assertRaisesRegex(ValueError,'Invented city alias'):
                reviews.check({**item,'aliases':'alt|'+item['zh']+'市'})

    def test_population_override_checks_the_identity_and_exact_scope(self):
        reviews=Reviews()
        for gid in (1855696,9192643,6697380):
            item={**reviews.labels[gid],'population':reviews.people[gid]['population']}
            self.assertEqual(reviews.check(item),reviews.labels[gid])
            with self.assertRaisesRegex(ValueError,'reviewed population'):
                reviews.check({**item,'population':'0'})
        self.assertEqual(reviews.people[9192643]['population'],'549')
        self.assertEqual(reviews.people[1855696]['population'],'19727')

    def test_reviewed_identity_detects_editorial_drift(self):
        reviewed = Reviews()
        row = next(iter(reviewed.labels.values()))
        self.assertEqual(reviewed.check(row), row)
        for field in ('country','lat','lon','zh','parent','role','rank','original','aliases'):
            with self.subTest(field=field), self.assertRaisesRegex(ValueError,'Changed reviewed'):
                reviewed.check({**row, field:row[field]+'x'})

    def test_short_township_alias_requires_both_suffixes_and_a_reviewed_id(self):
        self.assertEqual(reviewed_short_name('九河白族乡','jiuhebaizu'),('九河','jiuhe'))
        self.assertEqual(reviewed_short_name('九河乡','jiuhebaizu'),('',''))
        self.assertEqual(reviewed_short_name('九河白族乡','jiuhewazu'),('',''))
        self.assertEqual(reviewed_short_name('白族乡','baizu'),('',''))
        selected=Settlements(self.cn).review
        self.assertEqual(selected[12358572]['code'],'530721213')
        self.assertEqual(selected[12358503]['code'],'530828201')
        self.assertNotIn(6824889,selected)  # 通红 is missing part of the stem 通红甸

    def test_settlement_alias_preserves_admin_identity_and_population(self):
        settlements = Settlements(self.cn)
        place = {'id':'12358513','country':'CN','original':'Fengping','english':'Fengping',
                 'source':'local','division':'','zh':'','aliases':'','population':'69586',
                 'lon':'98.5177','lat':'24.39735'}
        for field, value in [('country','JP'), ('lon','102.203'), ('original','Feng Ping'),
                             ('aliases','Other'), ('division','533103105'), ('zh','风坪')]:
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'Review settlement identity'):
                settlements.consume({**place,field:value})
        self.assertFalse(settlements.consume({'id':'1806146'}))
        self.assertTrue(settlements.consume(place))
        with self.assertRaisesRegex(ValueError, 'Unmatched'):
            settlements.check({12358513:'PPLA4'})
        anchor = next(r for r in self.cn.additional() if r['division']=='533103105')
        merged = settlements.merge(anchor)
        self.assertEqual(merged,{**anchor,'original':'Fengping','english':'Fengping','population':'69586'})
        self.assertEqual((merged['id'],merged['zh']),('1533103105','风平镇'))
        self.assertEqual(anchor['population'],'0')

    def test_reference_points_agree_with_approved_samples(self):
        evidence = fetch_villages.manifest()
        selected = list(read_tsv(DATA/'village-review.tsv'))
        self.assertGreaterEqual(len(selected), 422)
        self.assertEqual(len(selected), len({r['code'] for r in selected}))
        self.assertFalse(set(evidence['excluded']) & {r['code'] for r in selected})
        for row in selected:
            extra = self.cn.extra[row['code']]
            self.assertEqual(extra['source'], 'area')
            self.assertEqual(extra['ref'], row['samples'])
            self.assertGreaterEqual(int(row['samples']), 3)
            self.assertEqual(row['name'], self.cn.nbs[row['code']])

    def test_village_candidate_requires_unambiguous_compatible_evidence(self):
        root = '532302'
        town = root+'101'
        key = town+'201'
        older = '532331'
        index = ({root:{'东山':key,'大山':None}}, {}, {},
                 {root:{'甲镇':town,'乙镇':root+'102'}}, {older:root}, {})
        record = {'county':root,'town':'甲镇','name':'东山村'}
        self.assertEqual(villages.match(record,index,None)[0],key)
        for changed in [{'town':'乙镇'},{'name':'大山村'},{'county':older,'town':''}]:
            self.assertIsNone(villages.match({**record,**changed},index,None))
        self.assertEqual(villages.match({**record,'county':older},index,None)[0],key)
        self.assertIsNone(villages.match(record,index,'42'))
        self.assertIsNone(villages.valid_box({'bbox':dict(xmin=104.2,xmax=109.3,ymin=24.1,ymax=26.7)}))

    def test_manifest_has_pinned_sources_by_edition(self):
        meta = sync.manifest()
        for key in ('nbs','mca'):
            item = meta['sources'][key]
            urls = sync.urls(key,item)
            self.assertEqual(set(urls),set(item['inputs']))
            for url in urls.values():
                self.assertIn('/'+item['commit']+'/',url)
            for changed in [{'commit':'main'},{'repository':'example/elsewhere'}]:
                with self.assertRaises(ValueError):
                    sync.urls(key,{**item,**changed})

    def test_only_exact_byte_ranges_may_be_reused(self):
        reader = fetch_villages.ColumnReader(None, {'bytes':9,'url':''})
        reader.parts = [(2,8,b'abcdef')]
        reader.seek(-5,2)
        self.assertEqual(reader.read(3), b'cde')
        self.assertEqual(reader.tell(),7)
        for offset in [-1,10]:
            with self.assertRaises(ValueError):
                reader.seek(offset)
        with self.assertRaises(ValueError):
            reader.fetch(2,11)


class Proposals(unittest.TestCase):
    def test_structured_diffs_keep_all_candidate_locations(self):
        with tempfile.TemporaryDirectory() as tmp:
            a,b=Path(tmp)/'before.tsv',Path(tmp)/'after.tsv'
            a.write_text('code\tname\n11\tA\n12\tB\n12\tC\n14\tE\n',encoding='utf-8')
            b.write_text('code\tname\n12\tB\n12\tD\n13\tC\n14\tE\n',encoding='utf-8')
            diff=list(sync.differences(a,b,'code'))
            self.assertEqual([d['kind'] for d in diff],['removed','changed','added'])
            self.assertEqual([r['name'] for r in diff[1]['before']],['B','C'])

    def test_reject_modified_reports_and_outdated_reviews(self):
        for value in ('../data', 'deadbeef', 'A'*64):
            with self.assertRaises(ValueError):
                sync.read_plan(value)
        with tempfile.TemporaryDirectory() as tmp, patch.object(sync,'WORK',Path(tmp)), patch.object(sync,'signature',return_value={'nbs.tsv':'a'}):
            plan = {'schema':1,'base':sync.signature(),'proposed':sync.signature(),
                    'reports':{'changes.jsonl':{'sha256':sha(b'')}}}
            raw=sync.serialized(plan)
            token=sha(raw)
            path=Path(tmp)/token
            path.mkdir()
            (path/'plan.json').write_bytes(raw)
            report=path/'changes.jsonl'
            report.write_bytes(b'')
            self.assertEqual(sync.read_plan(token)[2],[])
            report.write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError,'report has changed'):
                sync.read_plan(token)
            with patch.object(sync,'signature',return_value={'nbs.tsv':'b'}),self.assertRaisesRegex(ValueError,'catalogue changed'):
                sync.read_plan(token)
            (path/'plan.json').write_bytes(raw+b' ')
            with self.assertRaisesRegex(ValueError,'plan has changed'):
                sync.read_plan(token)

    def test_reject_corrupt_pinned_download_without_writing_canonical_data(self):
        info=sync.manifest()['sources']['mca']
        with tempfile.TemporaryDirectory() as tmp:
            directory=Path(tmp)
            name=next(iter(info['inputs']))
            (directory/name).write_bytes(b'partial data')
            with self.assertRaisesRegex(ValueError,'Changed input'):
                sync.source_files(directory,directory,'mca',info,True)
        self.assertEqual(sync.manifest()['sources']['mca'],info)


if __name__ == '__main__':
    unittest.main()
