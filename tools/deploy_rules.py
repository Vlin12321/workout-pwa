"""把 firestore.rules 部署到 Firebase（不用裝 Firebase CLI）。

用法：python tools/deploy_rules.py
金鑰：secrets/ 底下的服務帳戶 JSON（不進 git）。走 Firebase Rules REST API：建一份 ruleset，再把 cloud.firestore 的 release 指過去。
"""
import glob
import json
import pathlib
import sys

from google.oauth2 import service_account
from google.auth.transport.requests import AuthorizedSession

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = 'https://firebaserules.googleapis.com/v1'


def main():
    keys = glob.glob(str(ROOT / 'secrets' / '*.json'))
    if not keys:
        sys.exit('secrets/ 裡沒有服務帳戶金鑰')
    cred = service_account.Credentials.from_service_account_file(keys[0], scopes=['https://www.googleapis.com/auth/cloud-platform'])
    project = json.loads(pathlib.Path(keys[0]).read_text(encoding='utf-8'))['project_id']
    http = AuthorizedSession(cred)
    source = (ROOT / 'firestore.rules').read_text(encoding='utf-8')

    r = http.post(f'{API}/projects/{project}/rulesets', json={'source': {'files': [{'name': 'firestore.rules', 'content': source}]}})
    if not r.ok:
        sys.exit(f'建 ruleset 失敗 {r.status_code}: {r.text}')
    ruleset = r.json()['name']

    release = f'projects/{project}/releases/cloud.firestore'
    r = http.patch(f'{API}/{release}', json={'release': {'name': release, 'rulesetName': ruleset}})
    if r.status_code == 404:
        r = http.post(f'{API}/projects/{project}/releases', json={'name': release, 'rulesetName': ruleset})
    if not r.ok:
        sys.exit(f'發布失敗 {r.status_code}: {r.text}')
    print(f'已部署 {ruleset} → {release}')


if __name__ == '__main__':
    main()
