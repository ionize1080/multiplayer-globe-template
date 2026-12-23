"""Reconstruct the pinned, geometry-free village evidence pack for review."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import io
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import time

from .authorities import DATA, ROOT, sha
from .sync import fetch, verify_digest, write_atomic

STATISTICS = 'modood/Administrative-divisions-of-China'
BOUNDARIES = 'thedavidweng/china-village-boundaries'
WORK = ROOT / '.wrangler' / 'village-evidence'
GEOMETRY = {'geometry','geom','wkb_geometry','shape','wkb','the_geom'}


def manifest():
    doc = json.loads((DATA / 'village-inputs.json').read_bytes())
    tag = doc['release']
    if (doc['schema'] != 1 or doc['statistical'] != STATISTICS or doc['bounds'] != BOUNDARIES
            or not re.fullmatch(r'v[0-9]{4}\.[0-9]{2}', tag)):
        raise ValueError('Check the village source manifest')
    for name, item in doc['inputs'].items():
        if name == 'nbs-villages.csv':
            remote = 'villages.csv'
        elif re.fullmatch(r'historic-20\d\d\.json', name):
            remote = 'areas.json'
        else:
            raise ValueError('Unexpected statistical source')
        if item['name'] != remote:
            raise ValueError('Unexpected statistical input')
        verify_digest(item['sha256'])
        verify_digest(item['commit'], 40)
    seen = set()
    prefix = f'https://github.com/{BOUNDARIES}/releases/download/{tag}/'
    for item in doc['files']:
        name = item['file']
        if (not re.fullmatch(r'[a-z][a-z0-9_.-]*\.parquet', name) or name in seen
                or not 0 < item['bytes'] < 4_000_000_000 or item['rows'] < 1
                or item['url'] != prefix + name):
            raise ValueError('Unexpected release descriptor')
        seen.add(name)
        verify_digest(item['metadata'])
        verify_digest(item['sha256'])
    return doc


class ColumnReader(io.RawIOBase):
    """Parquet seeks are served from a bounded list of checked HTTP ranges."""
    def __init__(self, session, item):
        super().__init__()
        self.session = session
        self.size = item['bytes']
        self.url = item['url']
        self.position = 0
        self.parts = []
        self.used = 0

    def fetch(self, start, end):
        if not 0 <= start < end <= self.size or end - start > 12_500_000:
            raise ValueError('Unexpected column range')
        for left, right, data in self.parts:
            if left <= start < end <= right:
                return data[start-left:end-left]
        if self.used + end-start > 15_000_000 or len(self.parts) >= 150:
            raise ValueError('Unexpected column volume')
        headers = {'Range':f'bytes={start}-{end-1}', 'Accept-Encoding':'identity'}
        expected = f'bytes {start}-{end-1}/{self.size}'
        for attempt in range(3):
            try:
                with self.session.get(self.url, headers=headers, stream=True, timeout=40) as response:
                    if (response.status_code != 206 or response.headers.get('Content-Range') != expected
                            or not response.url.startswith('https://')):
                        raise ValueError('Release does not support this exact range')
                    data = response.raw.read(end-start+1)
                    if len(data) != end-start:
                        raise ValueError('Truncated column')
                    self.used += len(data)
                    self.parts.append((start, end, data))
                    return data
            except (ValueError, OSError):
                if attempt == 2:
                    raise
                time.sleep(attempt + 1)

    def seek(self, offset, whence=0):
        position = (0, self.position, self.size)[whence] + offset
        if not 0 <= position <= self.size:
            raise ValueError('Invalid release offset')
        self.position = position
        return position

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def read(self, n=-1):
        end = min(self.size, self.position+n if n >= 0 else self.size)
        if end <= self.position:
            return b''
        value = self.fetch(self.position, end)
        self.position = end
        return value


def metadata(session, item):
    import pyarrow.parquet as pq
    with ColumnReader(session, item) as source:
        file = pq.ParquetFile(source, pre_buffer=False)
        columns = [k for k in file.schema_arrow.names if k.lower() not in GEOMETRY]
        if 'bbox' not in columns or file.metadata.num_rows != item['rows']:
            raise ValueError('Village columns changed')
        ranges = []
        for i in range(file.num_row_groups):
            group = file.metadata.row_group(i)
            for j in range(group.num_columns):
                column = group.column(j)
                if column.path_in_schema.split('.')[0] not in columns:
                    continue
                start = column.dictionary_page_offset if column.has_dictionary_page else column.data_page_offset
                end = start + column.total_compressed_size
                if ranges and ranges[-1][1] >= start-3000:
                    ranges[-1][1] = max(end, ranges[-1][1])
                else:
                    ranges.append([start, end])
        for start, end in ranges:
            source.fetch(start, end)
        table = file.read(columns=columns, use_threads=False)
        result = io.BytesIO()
        pq.write_table(table.replace_schema_metadata(None), result)
        return result.getvalue()


def acquire(cache, verify_only=False, province=None):
    doc = manifest()
    folder = cache / 'locations'
    if not verify_only:
        import pyarrow
        if pyarrow.__version__ != doc['pyarrow']:
            raise ValueError('Use the pinned PyArrow version for reproducible output')
        folder.mkdir(exist_ok=True, parents=True)

    def obtain(path, target, load):
        if path.is_file():
            data = path.read_bytes()
        elif verify_only:
            raise FileNotFoundError(path)
        else:
            data = load()
        if sha(data) != target:
            raise ValueError(f'Unexpected evidence checksum at {path.name}')
        if not path.is_file():
            write_atomic(path, data)
        return path.name

    def statistics(item):
        url = f"https://raw.githubusercontent.com/{STATISTICS}/{item['commit']}/dist/{item['name']}"
        with TemporaryDirectory(dir=cache) as tmp:
            dest = Path(tmp)/item['name']
            fetch(url, dest)
            return dest.read_bytes()

    for name, item in doc['inputs'].items():
        obtain(cache/name, item['sha256'], lambda: statistics(item))

    def extract(item):
        def load():
            import requests
            with requests.Session() as session:
                return metadata(session, item)
        return obtain(folder/item['file'], item['metadata'], load)

    selected = [item for item in doc['files'] if not province or item['file'].startswith(province+'__')]
    if not selected:
        raise ValueError('No matching source province')
    with ThreadPoolExecutor(max_workers=3) as pool:
        valid = set(pool.map(extract, selected))
    if not province and valid != {p.name for p in folder.glob('*.parquet')}:
        raise ValueError('Unlisted inputs in the metadata folder')
    print('Verified statistical inputs:',len(doc['inputs']),'metadata files:',len(valid))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, default=WORK)
    parser.add_argument('--verify-only', action='store_true')
    parser.add_argument('--province', help='check a single release prefix')
    args = parser.parse_args()
    acquire(args.cache, args.verify_only, args.province)


if __name__ == '__main__':
    main()
