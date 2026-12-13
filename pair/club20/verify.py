"""Recompute the evidence from the ten patches offline. Requires Git and Node 24."""
import json, subprocess, tempfile, pathlib, shutil, hashlib, sys
from pathlib import Path
root = Path(__file__).resolve().parent
runs = json.loads((root / 'resultados.json').read_text())['runs']
node = sys.argv[1] if len(sys.argv)>1 else 'node'
for r in runs:
    name = r['run']
    patch = (root / 'parches' / (name+'.patch')).read_bytes()
    if hashlib.sha256(patch).hexdigest() != r['patchSha256']:
        raise ValueError('Patch changed: '+name)
    with tempfile.TemporaryDirectory() as d:
        work = Path(d).resolve() / 'checkout'
        shutil.copytree(root / 'base',work)
        subprocess.run(['git','apply','--whitespace=nowarn','-'],cwd=work,input=patch,check=True)
        test = root / 'scorer.mjs'
        data = json.loads(subprocess.check_output([node,'--permission','--allow-fs-read='+str(work),'--allow-fs-read='+str(test),str(test),str(work)],cwd=work))
        recorded = json.loads((root/'pruebas'/(name+'.json')).read_text())
        if data != recorded or data['passed']!=r['passed'] or data['cases'][0]['actual']!=r['quote']:
            raise ValueError('Result changed: '+name)
        print(name, 'con Criteria' if r['advice'] else 'sin Criteria', str(data['passed'])+'/'+str(data['total']), data['cases'][0]['actual'][2])
