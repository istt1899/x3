#!/usr/bin/env python3
"""Verify the current Waze Strelka build and its shared Store delivery."""
import argparse
import base64
import concurrent.futures
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
WAZE = ROOT / 'waze-strelka'
BUILD = WAZE / 'dist/publish/kaluga-cameras'
WAZE_TOOLS = WAZE / 'tools'
APP = 'marku_kaluga_cameras'
SERVICE = 'marku-kaluga-cameras'
RENDERER = 'cluster-render'
DEPLOY = 'mgu-deploy'
OWN = {APP, SERVICE}
UPSTREAM = {'waze-on-cluster', RENDERER}
REQUIRED = OWN | UPSTREAM
REPO = 'istt1899/x3'
STORE_CATALOG = f'https://github.com/{REPO}/releases/download/catalog/catalog.json'
MAIN_CATALOG = f'https://api.github.com/repos/{REPO}/contents/catalog.json'
OFFICIAL_CATALOG = 'https://github.com/robertnisipeanu/idrive-apps/releases/download/catalog/catalog.json'
UNIT_NODE_VERSION = '8.17.0'
CATALOG_LIMIT = 256 * 1024
ARTIFACT_LIMIT = 32 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def version(value):
    require(isinstance(value, str) and re.fullmatch(r'\d+\.\d+\.\d+', value),
            f'Invalid component version: {value!r}')
    return tuple(map(int, value.split('.')))


def index_catalog(raw):
    catalog = json.loads(raw)
    require(catalog['schema'] == 2, 'Invalid Store schema')
    entries = {item['id']: item for item in catalog['components']}
    require(len(entries) == len(catalog['components']), 'Duplicate component identity')
    return catalog, entries


def url_path(url):
    parsed = urllib.parse.urlsplit(url)
    require(parsed.scheme == 'https' and parsed.netloc == parsed.hostname
            and not parsed.query and not parsed.fragment, f'Invalid artifact URL: {url}')
    return parsed.hostname, urllib.parse.unquote(parsed.path)


def pinned_x3(host, path, filename):
    return host == 'raw.githubusercontent.com' and re.fullmatch(
        rf'/{REPO}/[0-9a-f]{{40}}/{re.escape(filename)}', path)


def verify_artifact_scope(item):
    component = item['id']
    release_version = item['version']
    version(release_version)
    artifact = item['artifact']
    name = f'{component}@{release_version}.tgz'
    require(artifact['name'] == name, f'Unexpected artifact name for {component}')
    require(type(artifact['size']) is int and 0 < artifact['size'] < ARTIFACT_LIMIT,
            f'Invalid artifact size for {component}')
    require(re.fullmatch(r'[0-9a-f]{64}', artifact['sha256']), f'Invalid SHA-256 for {component}')
    host, path = url_path(artifact['url'])
    if component in UPSTREAM:
        allowed = host == 'github.com' and path == (
            f'/robertnisipeanu/idrive-apps/releases/download/{name[:-4]}/{name}')
    else:
        tag_version = re.escape(release_version) if component == APP else r'\d+\.\d+\.\d+'
        release_path = rf'/{REPO}/releases/download/waze-strelka-{tag_version}/{re.escape(name)}'
        allowed = pinned_x3(host, path, name) or (host == 'github.com' and re.fullmatch(release_path, path))
    require(allowed, f'Unexpected artifact origin for {component}: {artifact["url"]}')


def verify_catalog(entries):
    require(REQUIRED <= entries.keys(), 'Missing Waze component or dependency')
    app = entries[APP]
    service = entries[SERVICE]
    require(app['kind'] == 'app' and app['build'] == 'unit' and app['mguHmi'] == ['ID7'],
            'Store must build the ID7 app on the unit')
    require({SERVICE, DEPLOY, RENDERER} <= app['requires'].keys(), 'App dependencies are incomplete')
    require(RENDERER in service['requires'], 'Native service must declare its renderer dependency')
    for key in REQUIRED:
        item = entries[key]
        verify_artifact_scope(item)
        for dependency, minimum in item.get('requires', {}).items():
            required_version = version(minimum)
            if dependency == DEPLOY and dependency not in entries:
                continue  # MGU Store provides the deploy component.
            require(dependency in entries and version(entries[dependency]['version']) >= required_version,
                    f'{key} cannot resolve {dependency} >= {minimum}')
    for item in (app, service):
        require(version(item['requires'][RENDERER]) >= (0, 8, 4),
                f'{item["id"]} must require a renderer with map recovery')
    host, path = url_path(app['icon'])
    icon_name = path.rsplit('/', 1)[-1]
    require(re.fullmatch(rf'{APP}@\d+\.\d+\.\d+\.png', icon_name)
            and pinned_x3(host, path, icon_name), 'App icon must point to a pinned x3 asset')
    require(re.fullmatch(r'[0-9a-f]{64}', app['iconSha256']), 'Invalid app icon SHA-256')


def verify_transition(current_catalog, previous_raw):
    prior_catalog, previous = index_catalog(previous_raw)
    require({key: value for key, value in prior_catalog.items() if key != 'components'}
            == {key: value for key, value in current_catalog.items() if key != 'components'},
            'Catalog top-level metadata changed')
    old_order = [item['id'] for item in prior_catalog['components']]
    new_order = [item['id'] for item in current_catalog['components']]
    require(old_order == new_order, 'Catalog component identities or order changed')
    current = {item['id']: item for item in current_catalog['components']}
    release_tag = f'waze-strelka-{current[APP]["version"]}'
    for key, item in current.items():
        old = previous[key]
        if key == SERVICE and item == old:
            continue
        if key in OWN:
            require(version(item['version']) > version(old['version']), f'{key} version must increase')
            artifact_path = url_path(item['artifact']['url'])[1]
            require(artifact_path == f'/{REPO}/releases/download/{release_tag}/{item["artifact"]["name"]}',
                    f'{key} update requires the versioned x3 release asset')
        else:
            require(item == old, f'Unrelated Store component changed: {key}')


def verify_bytes(data, artifact, origin):
    require(len(data) == artifact['size'] and digest(data) == artifact['sha256'],
            f'{origin} artifact differs: {artifact["name"]}')


def verify_build(entries, directory):
    _, built = index_catalog((directory / 'catalog.json').read_bytes())
    app_source = None
    for key in sorted(OWN):
        active = entries[key]
        packaged = built[key]
        for field in ('id', 'kind', 'version', 'requires', 'mguHmi', 'build'):
            require(active.get(field) == packaged.get(field), f'Built {key} {field} differs from Store')
        artifact = active['artifact']
        for field in ('name', 'size', 'sha256'):
            require(artifact[field] == packaged['artifact'][field],
                    f'Built {key} artifact {field} differs from Store')
        with (directory / artifact['name']).open('rb') as package:
            data = package.read(artifact['size'] + 1)
        verify_bytes(data, artifact, 'Built')
        if key == APP:
            app_source = data
    return app_source


def download(url, limit, timeout=30, accept='application/octet-stream'):
    request = urllib.request.Request(url, headers={
        'User-Agent': 'mgu-updater/0.8.67',
        'Accept': accept,
    })
    with urllib.request.urlopen(request, timeout=timeout) as response:
        require(urllib.parse.urlsplit(response.geturl()).scheme == 'https', f'Insecure redirect: {url}')
        data = response.read(limit + 1)
    require(len(data) <= limit, f'Download exceeds size bound: {url}')
    return data


def download_main_catalog(timeout):
    url = f'{MAIN_CATALOG}?ref=main&readback={time.time_ns()}'
    record = json.loads(download(url, 2 * CATALOG_LIMIT, timeout, 'application/vnd.github+json'))
    require(record['path'] == 'catalog.json' and record['encoding'] == 'base64',
            'Unexpected GitHub Contents response for main/catalog.json')
    data = base64.b64decode(''.join(record['content'].split()), validate=True)
    require(len(data) == record['size'] <= CATALOG_LIMIT, 'Invalid main/catalog.json response size')
    return data


def public_catalog_readers():
    return {
        STORE_CATALOG: lambda timeout: download(STORE_CATALOG, CATALOG_LIMIT, timeout),
        'GitHub main/catalog.json': download_main_catalog,
    }


def check_staged_base(expected):
    for location, fetch in public_catalog_readers().items():
        require(fetch(15) == expected, f'Staged baseline is stale: {location}')


def check_public_catalogs(expected):
    pending = public_catalog_readers()
    deadline = time.monotonic() + 180
    while pending:
        for location, fetch in list(pending.items()):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            try:
                if fetch(min(15, remaining)) == expected:
                    del pending[location]
            except urllib.error.HTTPError as error:
                if error.code not in {404, 502, 503, 504}:
                    raise
        if pending:
            remaining = deadline - time.monotonic()
            require(remaining > 0, 'Public catalog differs after retries: ' + ', '.join(pending))
            time.sleep(min(15, remaining))


def check_artifact(item):
    data = download(item['url'], item['size'])
    verify_bytes(data, item, 'Public')
    return item['name']


def verify_downloads(entries):
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        checked = list(pool.map(check_artifact, (entries[key]['artifact'] for key in sorted(REQUIRED))))
    app = entries[APP]
    icon = download(app['icon'], 128 * 1024)
    require(icon.startswith(b'\x89PNG\r\n\x1a\n') and digest(icon) == app['iconSha256'], 'Public icon differs')
    return checked


def checked_node(node, *arguments):
    try:
        process = subprocess.run([node, *arguments], capture_output=True, text=True, timeout=60, check=True)
    except subprocess.CalledProcessError as error:
        detail = error.stderr.strip() or error.stdout.strip()
        raise ValueError(f'Node check failed ({arguments[0]}): {detail}') from error
    return process.stdout.strip()


def verify_unit_checks(node, updater_root, candidate, previous, app_source):
    actual_version = checked_node(node, '-p', 'process.versions.node')
    require(actual_version == UNIT_NODE_VERSION,
            f'Expected unit Node {UNIT_NODE_VERSION}, got {actual_version}')
    linker = updater_root / 'tools/oap_link.js'
    require(linker.is_file(), f'Upstream OAP linker is missing: {linker}')
    official = download(OFFICIAL_CATALOG, CATALOG_LIMIT)
    with tempfile.TemporaryDirectory(prefix='strelka-store-check-') as scratch:
        temporary = Path(scratch)
        candidate_file = temporary / 'candidate.json'
        previous_file = temporary / 'previous.json'
        official_file = temporary / 'official.json'
        exact_source = temporary / 'app.tgz'
        for file, data in ((candidate_file, candidate), (previous_file, previous),
                           (official_file, official), (exact_source, app_source)):
            file.write_bytes(data)
        link_result = checked_node(node, WAZE_TOOLS / 'verify-oap-source.js', exact_source, linker)
        plan_result = checked_node(node, WAZE_TOOLS / 'verify_store_update_plan.js',
                                   '--updater-root', updater_root,
                                   '--previous-catalog', previous_file,
                                   '--candidate-catalog', candidate_file,
                                   '--original-catalog', official_file)
    return {'node': actual_version, 'sourceLink': link_result, 'storeUpdatePlan': json.loads(plan_result)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--catalog', type=Path, default=ROOT / 'catalog.json')
    parser.add_argument('--artifacts', type=Path, help='Directory with both built packages and their catalog')
    parser.add_argument('--previous-catalog', type=Path, help='Previously published catalog for transition checks')
    parser.add_argument('--updater-root', type=Path, help='Root of the official MGU Updater source checkout')
    parser.add_argument('--unit-node', type=Path, help=f'Path to the unit Node {UNIT_NODE_VERSION} executable')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--staged', action='store_true', help='Verify released artifacts before switching the catalog')
    mode.add_argument('--public', action='store_true', help='Verify both published catalogs and their artifacts')
    args = parser.parse_args()
    if bool(args.updater_root) != bool(args.unit_node):
        parser.error('--updater-root and --unit-node must be supplied together')
    if args.staged and not (args.previous_catalog and args.updater_root):
        parser.error('--staged requires --previous-catalog, --updater-root and --unit-node')
    unit_checks = None
    try:
        raw = args.catalog.read_bytes()
        catalog, entries = index_catalog(raw)
        verify_catalog(entries)
        previous = args.previous_catalog.read_bytes() if args.previous_catalog else raw
        if args.previous_catalog:
            verify_transition(catalog, previous)
        app_source = None
        if args.artifacts or args.updater_root or not args.public:
            app_source = verify_build(entries, args.artifacts or BUILD)
        if args.updater_root:
            unit_checks = verify_unit_checks(args.unit_node.resolve(), args.updater_root.resolve(),
                                            raw, previous, app_source)
        if args.public:
            check_public_catalogs(raw)
        checked = verify_downloads(entries) if args.public or args.staged else []
        if args.staged:
            check_staged_base(previous)
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
        parser.exit(1, f'Store verification failed: {error}\n')
    report = {'result': 'pass', 'components': {key: entries[key]['version'] for key in sorted(REQUIRED)},
              'catalogSha256': digest(raw), 'anonymousPublicArtifacts': checked}
    if unit_checks:
        report['unitChecks'] = unit_checks
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
