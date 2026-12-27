"""Prepare an unsigned candidate only, in a fresh job isolated from PyPI code."""
import base64
import json
import os
import re
import subprocess
from pathlib import Path


def version(text):
    if not re.fullmatch(r'(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}', text):
        raise ValueError('Expected a stable version triple')
    return tuple(map(int, text.split('.')))


def proposal(current, sidebar, freehand):
    if version(sidebar) < version(current['minimumSidebar']) or version(freehand) <= version(current['latest']):
        return None
    return dict(sequence=current['sequence'] + 1, latest=freehand, approved=freehand,
                minimumSidebar=sidebar, previous=current['approved'], status='approved')


def gh(*args):
    return subprocess.check_output(['gh', *args], text=True).strip()


def main():
    repo = os.environ['GH_REPO']
    sidebar, freehand = os.environ['PAIR'].removeprefix('Sidebar ').split(' / Freehand ')
    current = json.loads(json.loads(Path('docs/runtime.json').read_text())['payload'])
    candidate = proposal(current, sidebar, freehand)
    if not candidate:
        return
    branch = f'runtime/{freehand}-sidebar-{sidebar}'
    title = f'Review Freehand {freehand} for Sidebar {sidebar}'
    run = f"https://github.com/{repo}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    compare = f'https://github.com/{repo}/compare/main...{branch}?expand=1'
    notes = (f'[API check]({run}) passed. Review upstream changes and test Windows/WSL before approval. '
             'This unsigned candidate does not change installed runtimes. Sign locally per docs/compatibility.md.')
    if gh('pr', 'list', '--head', branch, '--state', 'all', '--json', 'number', '--jq', '.[].number'):
        return
    if title in gh('issue', 'list', '--state', 'all', '--limit', '200', '--json', 'title', '--jq', '.[].title').splitlines():
        return
    api = 'repos/' + repo
    if not gh('api', f'{api}/git/matching-refs/heads/{branch}', '--jq', '.[].ref'):
        sha = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
        gh('api', f'{api}/git/refs', '-f', 'ref=refs/heads/' + branch, '-f', 'sha=' + sha)
    path = 'docs/runtime-candidate.json'
    old = json.loads(gh('api', f'{api}/contents/{path}?ref={branch}'))
    if json.loads(base64.b64decode(old['content'])) != candidate:
        if old['sha'] != subprocess.check_output(['git', 'rev-parse', 'HEAD:' + path], text=True).strip():
            raise RuntimeError('Review branch has been edited; not overwriting it')
        content = base64.b64encode((json.dumps(candidate, indent=2) + '\n').encode()).decode()
        gh('api', f'{api}/contents/{path}', '-X', 'PUT', '-f', 'message=' + title, '-f', 'branch=' + branch,
           '-f', 'sha=' + old['sha'], '-f', 'content=' + content)
    try:
        print(gh('pr', 'create', '--draft', '--head', branch, '--base', 'main', '--title', title, '--body', notes))
    except subprocess.CalledProcessError:
        # GitHub can disallow creation of PRs by Actions even with pull-requests: write.
        print(gh('issue', 'create', '--title', title, '--body', f'[Open review PR]({compare})\n\n' + notes))


if __name__ == '__main__':
    main()
