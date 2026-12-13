"""Replay saved edits against the historical acceptance tests. Requires Node 24."""
import io, json, os, re, shutil, subprocess, tarfile, tempfile
from pathlib import Path

base = Path(__file__).resolve().parent
repo = base.parents[2] / 'serrano-lab'
node = shutil.which(os.environ.get('NODE', 'node'))
tasks = json.loads((base / 'plan.json').read_text())
records = json.loads((base / 'codigo.json').read_text())

def git(*args):
    return subprocess.check_output(['git', '-C', repo, *args])

def check(task, name):
    spec = tasks[task]
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp).resolve()
        tree = git('archive', spec['before'])
        with tarfile.open(fileobj=io.BytesIO(tree)) as archive:
            for item in archive:
                if item.isfile():
                    target = (work / item.name).resolve()
                    assert work in target.parents
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(archive.extractfile(item).read())
        if name == 'fixed':
            file = spec['target']
            (work / file).write_bytes(git('show', spec['after']+':'+file))
        elif name != 'before':
            patch = base / 'parches' / (name+'.patch')
            subprocess.run(['git', 'apply', '--include=lib/*', '--include=public/*', str(patch)],
                           check=True, cwd=work)
        file = spec['testFile']
        (work / file).write_bytes(git('show', spec['after']+':'+file))
        scratch = work / 'tmp'
        scratch.mkdir()
        cmd = [node, '--permission', '--allow-fs-read='+str(work), '--allow-fs-write='+str(scratch),
               '--test-isolation=none', '--test', '--test-reporter=tap', file]
        result = subprocess.run(cmd, cwd=work, capture_output=True, text=True, timeout=20,
                                env={'HOME':str(work), 'TMPDIR':str(scratch)})
        output = result.stdout + result.stderr
        tests = re.findall('^(ok|not ok) [0-9]+ - (.*)$', output, re.M)
        failed = [n for state,n in tests if state!='ok']
        primary = ('ok', spec['test']) in tests
        if name in ('fixed', 'before'):
            assert primary == (name == 'fixed'), output
            if primary:
                assert result.returncode == 0, output
        else:
            row = records[name]
            assert row['model']=='claude-opus-5-5'
            assert (spec['tip'] in row['advice']) == name.startswith(task+'_t')
            assert (primary, failed, len(tests), result.returncode == 0) == (
                row['primary'], row['failed'], row['total'], row['all']), output
            assert row['passed'] == len(tests) - len(failed)
            print(name, 'target', primary, 'file', str(row['passed'])+'/'+str(len(tests)))

if __name__ == '__main__':
    for task in tasks:
        check(task, 'before')
        check(task, 'fixed')
    for name in records:
        check(name.split('_')[0], name)
