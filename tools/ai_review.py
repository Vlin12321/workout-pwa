"""電腦端 AI 檢討（v0.3.1）：Windows 工作排程器每 30 分鐘跑一次（tools/install_review_task.ps1 註冊）。

流程：
  1. 讀 Firestore（secrets/ 服務帳戶金鑰）：users 底下取 updatedAt 最新的 uid，找最近 7 天在 App 裡記的場次
     （source == 'app'）中還沒有 reviews/{id} 的。沒有就結束——這一步不花 token。
  2. 有新場次：把整個 users/{uid} 讀下來，用 tools/review_context.mjs（App 同一套引擎）算好比對、規則卡、
     部位組數，加上 ../fitness/ 的增重計畫與體重紀錄，交給 headless `claude -p` 寫檢討（固定 JSON 格式）。
  3. 驗證加組卡（課表與動作存在、那個部位真的不足、沒在減組、加完不超過 6 組、沒有同一張還沒處理的），
     寫回 users/{uid}/reviews/{場次 id}，再用 ../tg-notify/send.py 推摘要。

分工（2026-12-22 使用者定案）：規則建議卡（加重／減組／降重）維持規則決定；AI 只寫補充說明、加組卡、紀錄異常，
不改也不撤規則卡。repo 是公開的：檢討內容、個人紀錄一律不寫進 repo，狀態與記錄檔放 secrets/ai-review/（gitignore）。

登入過期：claude 回「Failed to authenticate／OAuth expired」之類 → 記在 state.json、推一次 TG 請使用者重新登入，
之後每次排程看到記號就直接結束、不再呼叫 claude（不像 claude-scheduler 無限重試）。
~/.claude/.credentials.json 的修改時間變了（使用者 /login 過）就自動解除；也可以 --resume 手動解除。
其他錯誤（額度、網路）：那一場下次排程再試，連續失敗 3 次就推 TG、跳過那場。

用法：
  python tools/ai_review.py              排程用：有新場次才檢討
  python tools/ai_review.py --dry-run    只印出要檢討的場次與給 Claude 的輸入，不呼叫、不寫入
  python tools/ai_review.py --session ID [--uid UID]   強制檢討指定場次（測試用；已有檢討會覆蓋）
  python tools/ai_review.py --resume     重新登入 claude 之後解除停止記號
  python tools/ai_review.py --status     看狀態
  加 --no-tg 不推 Telegram。環境變數 WORKOUT_REVIEW_CLAUDE 可以換掉 claude 執行檔（測試用假 claude）。
"""
import argparse
import datetime as dt
import glob
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import traceback

ROOT = pathlib.Path(__file__).resolve().parent.parent
STATE_DIR = ROOT / 'secrets' / 'ai-review'
STATE = STATE_DIR / 'state.json'
LOG = STATE_DIR / 'log.txt'
FITNESS = ROOT.parent / 'fitness'
TG_SEND = ROOT.parent / 'tg-notify' / 'send.py'
CRED = pathlib.Path.home() / '.claude' / '.credentials.json'

MODEL = 'sonnet'
LOOKBACK_DAYS = 7          # 只檢討最近幾天記的場次（第一次跑不會把舊紀錄全部檢討一遍）
MAX_PER_RUN = 2
MAX_FAIL = 3
CLAUDE_TIMEOUT = 600
ADD_SET_MAX = 6            # 跟 js/engine/review.js 一致

AUTH_RE = re.compile(r'authenticat|oauth|not logged in|/login|log ?in again|invalid api key|401|credential', re.I)

SCHEMA = {
    'type': 'object',
    'properties': {
        'summary': {'type': 'string'},
        'notes': {'type': 'array', 'items': {'type': 'object', 'properties': {'ex': {'type': ['string', 'null']}, 'text': {'type': 'string'}}, 'required': ['text']}},
        'anomalies': {'type': 'array', 'items': {'type': 'object', 'properties': {'ex': {'type': ['string', 'null']}, 'text': {'type': 'string'}}, 'required': ['text']}},
        'addSets': {'type': 'array', 'items': {'type': 'object', 'properties': {
            'routineId': {'type': 'string'}, 'ex': {'type': 'string'}, 'add': {'type': 'integer'},
            'part': {'type': 'string'}, 'why': {'type': 'string'}}, 'required': ['routineId', 'ex', 'add', 'part', 'why']}},
    },
    'required': ['summary', 'notes', 'anomalies', 'addSets'],
}

SYSTEM = '你是使用者的健身紀錄檢討助手。只輸出符合指定 JSON 格式的內容，不要多餘文字。一律用自然的繁體中文（台灣用語），絕對不可出現簡體字。'

INSTRUCTIONS = """使用者剛在健身紀錄 App 練完一場，請寫這場的檢討。

分工（使用者定案，一定要遵守）：
- App 的「規則建議卡」（下面每個動作的 ruleCard：減組／降重／改負重／加回一組）以及加重時機與重量（next）由規則決定。你不改、不撤、不重算這些數字。
  如果你認為某張規則卡這次不適用（例如明顯是紀錄錯誤、當天狀況），只在 notes 裡說明理由，由使用者自己決定要不要略過。
- 不要建議組間休息時間（一律當作足夠），不要建議換變化式。
- 你負責補充：跨動作／部位的判斷、部位組數不足時建議加在哪個課表的哪個動作（addSets）、抓紀錄異常（anomalies）、用文字說明原因。

欄位：
- summary：一兩句總評（60 字內），講這場最重要的事。
- notes：最多 4 則補充說明，ex 填動作 id（整場的事填 null）。沒有值得說的就少寫，不要湊數，不要重述 App 已經顯示的比對結果。
- anomalies：疑似紀錄錯誤（重量或次數跟前後場比明顯不合理、單位疑似填錯、組數異常）。沒有就給空陣列。
- addSets：只在 parts.list 裡 status 為 "low"（低於目標）的部位才可以建議，最多 2 張；每張是「在 routines 裡某個課表的某個已有動作加 add 組（1 或 2）」，
  part 填那個部位的 id，why 用一句話說明為什麼選這個課表與動作（例如那天的總量較輕、那個動作還有加組空間）。
  不要選 reduced:true（減組中）的動作，加完不超過 6 組；pendingAddSets 裡已經建議過、使用者還沒處理的不要重複。部位都夠就給空陣列。

參考資料：
- context：App 用規則引擎整理好的這場紀錄（sets 是「重量×每組次數」，F＝力竭組；extra＝熱身或遞減組，不算正式組）、同課表前幾場（history）、最近一輪的部位組數（parts）、目前課表（routines）。
- fitness：使用者自己的增重計畫與體重紀錄（只當背景參考，檢討重點仍是這場訓練；不要在檢討裡複述個人健康細節）。
"""


# ---------------- 小工具 ----------------

def now_local():
    return dt.datetime.now()


def log(msg):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    line = f'{now_local():%Y-%m-%d %H:%M:%S} {msg}\n'
    if LOG.exists() and LOG.stat().st_size > 300_000:
        LOG.replace(LOG.with_suffix('.old.txt'))
    with open(LOG, 'a', encoding='utf-8') as f:
        f.write(line)
    try:
        print(line, end='')
    except Exception:
        pass


def load_state():
    try:
        return json.loads(STATE.read_text(encoding='utf-8'))
    except Exception:
        return {}


def save_state(st):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, ensure_ascii=False, indent=1), encoding='utf-8')


def cred_mtime():
    try:
        return CRED.stat().st_mtime
    except OSError:
        return None


def no_window():
    return subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0


def tg(text, enabled=True):
    if not enabled:
        log(f'[TG 略過] {text[:80]}')
        return
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    f = STATE_DIR / 'tg-last.txt'
    f.write_text(text, encoding='utf-8')
    py = sys.executable.replace('pythonw.exe', 'python.exe')
    r = subprocess.run([py, str(TG_SEND), '-f', str(f)], cwd=str(TG_SEND.parent), capture_output=True, creationflags=no_window())
    if r.returncode != 0:
        log(f'TG 失敗：{r.stdout.decode("utf-8", "replace")[-300:]} {r.stderr.decode("utf-8", "replace")[-300:]}')


def doc_id(session_id):
    return str(session_id).replace('/', '%2F')


def fitness_refs():
    """給 Claude 的背景：增重計畫全文＋體重與體態的早上體重紀錄那一節。檔案不在就略過。"""
    out = []
    p = FITNESS / '增重計畫.md'
    if p.exists():
        out.append('## 增重計畫.md\n' + p.read_text(encoding='utf-8'))
    p = FITNESS / '體重與體態.md'
    if p.exists():
        t = p.read_text(encoding='utf-8')
        i = t.find('## 早上體重紀錄')
        if i >= 0:
            j = t.find('\n## ', i + 5)
            out.append('## 體重與體態.md（早上體重紀錄）\n' + t[i:j if j > 0 else None])
    return '\n\n'.join(out)


# ---------------- Firestore ----------------

def init_db():
    import firebase_admin
    from firebase_admin import credentials, firestore
    keys = glob.glob(str(ROOT / 'secrets' / '*.json'))
    if not keys:
        raise SystemExit('secrets/ 裡沒有服務帳戶金鑰')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(keys[0]))
    return firestore.client(), firestore


def pick_user(db, uid=None):
    if uid:
        snap = db.collection('users').document(uid).get()
        if not snap.exists:
            raise SystemExit(f'沒有 users/{uid}')
        return snap
    users = [u for u in db.collection('users').stream()]
    if not users:
        return None
    def ts(u):
        v = (u.to_dict() or {}).get('updatedAt')
        return v.timestamp() if hasattr(v, 'timestamp') else 0
    return max(users, key=ts)


def plain(x):
    """Firestore 的 Timestamp 之類轉成 JSON 可以放的東西。"""
    if isinstance(x, dict):
        return {k: plain(v) for k, v in x.items()}
    if isinstance(x, list):
        return [plain(v) for v in x]
    if hasattr(x, 'isoformat'):
        return x.isoformat()
    return x


def new_sessions(user_ref, st, since):
    """最近 since 以後、App 記的、還沒檢討、失敗沒超過上限的場次（舊→新）。只讀這幾天的場次，不花多少讀取量。"""
    out = []
    from google.cloud.firestore_v1.base_query import FieldFilter
    for d in user_ref.collection('sessions').where(filter=FieldFilter('start', '>=', since)).stream():
        s = d.to_dict()
        if s.get('source') != 'app':
            continue
        if st.get('failures', {}).get(s['id'], 0) >= MAX_FAIL:
            continue
        if user_ref.collection('reviews').document(doc_id(s['id'])).get().exists:
            continue
        out.append(s)
    out.sort(key=lambda s: str(s.get('start')))
    return out


def pending_add_sets(user_ref, program):
    """之前的檢討裡、使用者還沒按套用或略過的加組卡。"""
    done = (program or {}).get('aiAdd') or {}
    out = []
    for d in user_ref.collection('reviews').stream():
        r = d.to_dict()
        for i, a in enumerate(r.get('addSets') or []):
            if f'{d.id}|{i}' not in done:
                out.append({'routineId': a.get('routineId'), 'ex': a.get('ex'), 'add': a.get('add')})
    return out


# ---------------- Claude ----------------

def claude_exe():
    return os.environ.get('WORKOUT_REVIEW_CLAUDE') or shutil.which('claude') or str(pathlib.Path.home() / '.local' / 'bin' / 'claude.exe')


class AuthError(Exception):
    pass


def call_claude(prompt):
    exe = claude_exe()
    cmd = [exe, '-p', '--model', MODEL, '--output-format', 'json', '--tools', '',
           '--system-prompt', SYSTEM, '--json-schema', json.dumps(SCHEMA, ensure_ascii=False),
           '--setting-sources', 'project', '--no-session-persistence']
    if exe.endswith('.py'):
        cmd = [sys.executable.replace('pythonw.exe', 'python.exe'), exe] + cmd[1:]
    work = tempfile.mkdtemp(prefix='workout-review-')   # 空資料夾：不會載到任何 CLAUDE.md
    try:
        r = subprocess.run(cmd, input=prompt.encode('utf-8'), capture_output=True, cwd=work,
                           timeout=CLAUDE_TIMEOUT, creationflags=no_window())
    finally:
        shutil.rmtree(work, ignore_errors=True)
    out = r.stdout.decode('utf-8', 'replace').strip()
    err = r.stderr.decode('utf-8', 'replace').strip()
    try:
        res = json.loads(out)
    except Exception:
        res = None
    if not isinstance(res, dict) or res.get('is_error') or r.returncode != 0:
        msg = (res or {}).get('result') if isinstance(res, dict) else None
        msg = msg or err or out or f'exit {r.returncode}'
        if AUTH_RE.search(msg):
            raise AuthError(msg[:300])
        raise RuntimeError(msg[:300])
    data = res.get('structured_output')
    if not isinstance(data, dict):
        text = res.get('result') or ''
        m = re.search(r'\{.*\}', text, re.S)
        if not m:
            raise RuntimeError(f'回覆不是 JSON：{text[:200]}')
        data = json.loads(m.group(0))
    return data, res


# ---------------- 檢討 ----------------

def build_context(data, session_id):
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False)
        dump = f.name
    try:
        node = shutil.which('node') or r'C:\Program Files\nodejs\node.exe'
        r = subprocess.run([node, str(ROOT / 'tools' / 'review_context.mjs'), dump, session_id],
                           capture_output=True, cwd=str(ROOT), creationflags=no_window())
        if r.returncode != 0:
            raise RuntimeError('review_context 失敗：' + r.stderr.decode('utf-8', 'replace')[-500:])
        return json.loads(r.stdout.decode('utf-8'))
    finally:
        os.unlink(dump)


def validate(out, ctx, pending):
    """只留下合規的加組卡；其他欄位截長度。"""
    routines = {r['id']: r for r in ctx['routines']}
    low = {p['part'] for p in ctx['parts']['list'] if p['status'] == 'low'}
    seen = {(p['routineId'], p['ex']) for p in pending}
    adds, dropped = [], []
    for a in out.get('addSets') or []:
        r = routines.get(a.get('routineId'))
        item = next((i for i in r['items'] if i['ex'] == a.get('ex')), None) if r else None
        add = a.get('add')
        why = None
        if not item:
            why = '課表或動作不存在'
        elif a.get('part') not in low:
            why = f'部位 {a.get("part")} 不是不足'
        elif item.get('reduced'):
            why = '減組中'
        elif not isinstance(add, int) or not 1 <= add <= 2 or item['sets'] + add > ADD_SET_MAX:
            why = f'組數不合（{item["sets"]}+{add}）'
        elif (r['id'], item['ex']) in seen:
            why = '已有同一張待處理'
        if why:
            dropped.append(f'{a.get("routineId")}/{a.get("ex")}：{why}')
            continue
        seen.add((r['id'], item['ex']))
        adds.append({'routineId': r['id'], 'routineName': r['name'], 'ex': item['ex'], 'exName': item['name'],
                     'add': add, 'from': item['sets'], 'part': a['part'], 'why': str(a.get('why', ''))[:200]})
        if len(adds) >= 2:
            break
    clip = lambda lst, n: [{'ex': x.get('ex'), 'text': str(x.get('text', ''))[:300]} for x in (lst or [])[:n] if x.get('text')]
    return {
        'summary': str(out.get('summary', ''))[:200],
        'notes': clip(out.get('notes'), 5),
        'anomalies': clip(out.get('anomalies'), 5),
        'addSets': adds,
    }, dropped


def tg_text(rev, ctx):
    s = ctx['session']
    name = s['routine']['name'] if s['routine'] else '訓練'
    lines = [f'🏋️ AI 檢討：{name}（{s["date"][5:10].replace("-", "/")}）', rev['summary']]
    for n in rev['notes'][:3]:
        lines.append(f'・{n["text"]}')
    for a in rev['anomalies']:
        lines.append(f'⚠️ {a["text"]}')
    for a in rev['addSets']:
        lines.append(f'➕ {a["routineName"]} {a["exName"]} +{a["add"]} 組（{a["why"]}）')
    if rev['addSets']:
        lines.append('加組卡在 App「統計」頁，按套用或略過。')
    return '\n'.join(l for l in lines if l)


def review_one(db, fs, user_snap, session, st, use_tg, dry):
    uid = user_snap.id
    ref = user_snap.reference
    ud = user_snap.to_dict() or {}
    sessions = [plain(d.to_dict()) for d in ref.collection('sessions').stream()]
    data = {'program': plain(ud.get('program')), 'settings': plain(ud.get('settings') or {}), 'sessions': sessions}
    ctx = build_context(data, session['id'])
    pending = pending_add_sets(ref, ud.get('program'))
    payload = {'context': ctx, 'pendingAddSets': pending, 'fitness': fitness_refs()}
    prompt = INSTRUCTIONS + '\n\n```json\n' + json.dumps(payload, ensure_ascii=False) + '\n```\n'
    if dry:
        print(prompt)
        log(f'[dry-run] {session["id"]} prompt {len(prompt)} 字')
        return
    out, meta = call_claude(prompt)
    rev, dropped = validate(out, ctx, pending)
    if dropped:
        log(f'丟掉的加組卡：{"；".join(dropped)}')
    s = ctx['session']
    doc = {
        'v': 1, 'sessionId': session['id'], 'sessionStart': session.get('start'),
        'routineId': s['routine']['id'] if s['routine'] else None,
        'routineName': s['routine']['name'] if s['routine'] else None,
        'model': next(iter((meta.get('modelUsage') or {}).keys()), MODEL),
        'createdAt': fs.SERVER_TIMESTAMP, **rev,
    }
    ref.collection('reviews').document(doc_id(session['id'])).set(doc)
    cost = meta.get('total_cost_usd')
    usage = meta.get('usage') or {}
    log(f'檢討完成 {uid[:6]}… {session["id"]}：加組 {len(rev["addSets"])}、異常 {len(rev["anomalies"])}；'
        f'tokens in {usage.get("input_tokens")}+cache {usage.get("cache_read_input_tokens")}/{usage.get("cache_creation_input_tokens")} out {usage.get("output_tokens")}；≈${cost}')
    tg(tg_text(rev, ctx), use_tg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--uid')
    ap.add_argument('--session')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--resume', action='store_true')
    ap.add_argument('--status', action='store_true')
    ap.add_argument('--no-tg', action='store_true')
    a = ap.parse_args()
    use_tg = not a.no_tg
    st = load_state()

    if a.status:
        print(json.dumps(st, ensure_ascii=False, indent=1))
        return
    if a.resume:
        st.pop('auth_blocked', None)
        save_state(st)
        log('手動解除登入停止記號')
        return

    blk = st.get('auth_blocked')
    if blk and not a.dry_run:
        if cred_mtime() and cred_mtime() != blk.get('cred_mtime'):
            log('偵測到 claude 重新登入過，解除停止記號')
            st.pop('auth_blocked', None)
            save_state(st)
        else:
            return   # 還沒重新登入：安靜結束，不呼叫 claude、不重推

    st['last_check'] = now_local().isoformat(timespec='seconds')
    save_state(st)
    db, fs = init_db()
    user = pick_user(db, a.uid)
    if not user:
        return
    if a.session:
        snap = user.reference.collection('sessions').document(doc_id(a.session)).get()
        if not snap.exists:
            raise SystemExit(f'沒有這場：{a.session}')
        todo = [snap.to_dict()]
    else:
        since = (now_local() - dt.timedelta(days=LOOKBACK_DAYS)).strftime('%Y-%m-%dT%H:%M')
        todo = new_sessions(user.reference, st, since)[:MAX_PER_RUN]
    if not todo:
        return

    for s in todo:
        try:
            review_one(db, fs, user, s, st, use_tg, a.dry_run)
            st.get('failures', {}).pop(s['id'], None)
            st.pop('auth_notified', None)
        except AuthError as e:
            log(f'claude 登入失效，停止：{e}')
            st['auth_blocked'] = {'at': now_local().isoformat(timespec='seconds'), 'cred_mtime': cred_mtime(), 'error': str(e)}
            last = st.get('auth_notified')
            if last and now_local() - dt.datetime.fromisoformat(last) < dt.timedelta(hours=24):
                save_state(st)
                return   # 24 小時內推過了（例如憑證檔被別的程式動過、解除後又失敗），不重推
            st['auth_notified'] = now_local().isoformat(timespec='seconds')
            save_state(st)
            tg('⚠️ 健身 AI 檢討暫停：電腦上的 Claude 登入過期了。\n請在電腦終端機執行 claude，輸入 /login 重新登入；登完下一次排程（30 分鐘內）會自動恢復，'
               '把還沒檢討的場次補上。', use_tg)
            return
        except Exception as e:
            n = st.setdefault('failures', {}).get(s['id'], 0) + 1
            st['failures'][s['id']] = n
            log(f'檢討失敗（第 {n} 次）{s["id"]}：{e}\n{traceback.format_exc(limit=3)}')
            if n >= MAX_FAIL:
                tg(f'⚠️ 健身 AI 檢討：{str(s.get("start"))[:10]} 那場連續失敗 {n} 次，先跳過。\n最後的錯誤：{str(e)[:200]}', use_tg)
        save_state(st)


if __name__ == '__main__':
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:
        log(f'未預期的錯誤：{e}\n{traceback.format_exc()}')
        sys.exit(1)
