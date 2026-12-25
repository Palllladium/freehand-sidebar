"""Check a locally built Freehand Sidebar VSIX without extracting or publishing it."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from urllib.request import urlopen
import xml.etree.ElementTree as ET
from zipfile import ZipFile


def require(condition, problem):
    if not condition:
        raise SystemExit('Release check failed: ' + problem)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file', nargs='?', type=Path)
    parser.add_argument('--online', action='store_true', help='also verify the public README images and privacy notice')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    manifest = json.loads((root / 'package.json').read_bytes())
    lock = json.loads((root / 'package-lock.json').read_bytes())
    version = manifest['version']
    require(version == lock['version'] == lock['packages']['']['version'], 'lockfile version mismatch')
    target = 'win32-x64'
    artifact = args.file or root / f"{manifest['name']}-{target}-{version}.vsix"
    require(artifact.is_file(), f'missing artifact {artifact.name}')
    with ZipFile(artifact) as z:
        require(z.testzip() is None, 'bad archive checksum')
        names = z.namelist()
        require(len(names) == len(set(names)), 'duplicate archive member')
        files = {'media/freehand.svg', 'media/icon.png', 'PRIVACY.md',
                 'out/THIRD_PARTY_NOTICES.txt'}
        files.update('out/' + f.stem + '.js' for f in (root / 'src').glob('*.ts') if not f.name.endswith('.d.ts'))
        expected = {'extension.vsixmanifest', '[Content_Types].xml', 'extension/package.json',
                    'extension/readme.md', 'extension/changelog.md', 'extension/LICENSE.txt'}
        expected.update('extension/' + f for f in files)
        require(set(names) == expected, f'unexpected or missing files: {sorted(set(names) ^ expected)}')
        for f in files:
            require(z.read('extension/' + f) == (root / f).read_bytes(), f'stale file: {f}')
        require(b'.pane-shell' in z.read('extension/out/view.js'), 'missing bundled panel styles')
        identity = ET.fromstring(z.read('extension.vsixmanifest')).find('.//{*}Identity')
        require(identity is not None, 'missing identity')
        for key in ('name', 'publisher', 'version', 'main', 'engines', 'icon', 'capabilities', 'keywords', 'categories'):
            require(json.loads(z.read('extension/package.json'))[key] == manifest[key], 'manifest mismatch: ' + key)
        for k, v in [('Id', manifest['name']), ('Publisher', manifest['publisher']),
                     ('Version', version), ('TargetPlatform', target)]:
            require(identity.get(k) == v, 'incorrect VSIX ' + k)
        require(f'## {version}' in z.read('extension/changelog.md').decode(), 'missing release notes')
        readme = z.read('extension/readme.md').decode()
        require(f"## What's new in {version}" in readme, 'missing current Marketplace highlights')
        images = re.findall(r'!\[[^\]]*\]\(([^)]+)\)', readme)
        repo = manifest['repository']['url'].removesuffix('.git')
        gallery = ['docs/social-preview.png'] + [f'docs/screenshots/{name}.png' for name in ('sessions', 'chat', 'models', 'review')]
        urls = [repo + '/raw/HEAD/' + f for f in gallery]
        badges = ['https://img.shields.io/github/v/release/Palllladium/freehand-sidebar',
                  'https://img.shields.io/github/actions/workflow/status/Palllladium/freehand-sidebar/ci.yml?label=CI',
                  'https://img.shields.io/badge/license-MIT-blue']
        require(images == badges + urls, 'unexpected README image URLs')
        require(repo + '/blob/HEAD/docs/demo.gif' in readme, 'missing demo link')
        demo = (root / 'docs/demo.gif').read_bytes()
        require(demo.startswith(b'GIF89a') and len(demo) < 1024 * 1024, 'check demo size and format')
        privacy = repo + '/blob/HEAD/PRIVACY.md'
        require(f'[Privacy notice]({privacy})' in readme, 'missing public privacy notice link')
        for f, url in zip(gallery, urls):
            image = (root / f).read_bytes()
            require(image.startswith(b'\x89PNG\r\n\x1a\n'), 'invalid PNG: ' + f)
            if args.online:
                with urlopen(url, timeout=15) as response:
                    require(response.read(len(image) + 1) == image, 'public screenshot missing or outdated: ' + f)
        if args.online:
            with urlopen(repo + '/raw/HEAD/PRIVACY.md', timeout=15) as response:
                notice = z.read('extension/PRIVACY.md').decode().splitlines()
                require(response.read(131072).decode().splitlines() == notice, 'public privacy notice missing or outdated')
    print(f'{artifact.name}: {len(names)} files verified, SHA256 {hashlib.sha256(artifact.read_bytes()).hexdigest()}')


if __name__ == '__main__':
    main()
