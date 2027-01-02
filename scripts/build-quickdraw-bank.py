"""Build a reproducible, bounded offline Quick Draw bank from the official CC BY 4.0 source.

Retain the legacy examples for regression. Fetch 30 distinct new examples per
class, with source keys and independent-from-bank holdout records. A Google
recognized flag and geometric filtering are not a human quality guarantee.
"""
import argparse, concurrent.futures, gzip, hashlib, json, pathlib, time, urllib.parse, urllib.request
from collections import Counter

parser=argparse.ArgumentParser()
parser.add_argument('--legacy',required=True)
parser.add_argument('--out',required=True)
parser.add_argument('--manifest',required=True)
parser.add_argument('--holdout',required=True)
parser.add_argument('--labels',default='assets/quickdraw/labels.json')
parser.add_argument('--workers',type=int,default=8)
args=parser.parse_args()
labels=json.loads(pathlib.Path(args.labels).read_text())
assert len(labels)==345 and len(set(labels))==345
old=json.loads(gzip.decompress(pathlib.Path(args.legacy).read_bytes()))
SIZE=393216
SEED='doodle-bank-v2'
def digest(obj):
    return hashlib.sha256(json.dumps(obj,separators=(',',':'),sort_keys=True).encode()).hexdigest()
def validate(drawing):
    if not isinstance(drawing,list) or not 1<=len(drawing)<=20: return None
    pts=[]
    for st in drawing:
        if not isinstance(st,list) or len(st)!=2 or not all(isinstance(a,list) for a in st) or not len(st[0])==len(st[1]) or not st[0]: return None
        for x,y in zip(*st):
            if type(x)!=int or type(y)!=int or min(x,y)<0 or max(x,y)>255: return None
            pts.append((x,y))
    if not 12<=len(pts)<=240: return None
    xs,ys=zip(*pts); w=max(xs)-min(xs); h=max(ys)-min(ys)
    if max(w,h)<100 or min(w,h)<5 or len(set(pts))<10: return None
    return min(2,(len(drawing)-1)//4)
def get_range(cat,start):
    url='https://storage.googleapis.com/quickdraw_dataset/full/simplified/'+urllib.parse.quote(cat,safe='')+'.ndjson'
    end=start+SIZE-1
    req=urllib.request.Request(url,headers={'Range':f'bytes={start}-{end}','Accept-Encoding':'identity','User-Agent':'DoodleLoop-offline-bank/2'})
    with urllib.request.urlopen(req,timeout=30) as resp:
        if resp.status!=206 or not resp.headers.get('Content-Range','').startswith(f'bytes {start}-'): raise ValueError('range not honored')
        etag=resp.headers.get('ETag')
        data=resp.read(SIZE+1)
        if len(data)>SIZE: raise ValueError('oversize range')
    lines=data.splitlines()
    lines=lines[1:] if start else lines
    if not data.endswith(b'\n'): lines=lines[:-1]
    return lines,{'range':f'{start}-{end}','sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data),'etag':etag}
def build(cat):
    prior=old.get(cat,[])
    assert prior
    # Legacy exact duplicates (if any) can be dropped without changing index0.
    prior=list({digest(x):x for x in reversed(prior)}.values())[::-1]
    hashes=set(map(digest,prior)); ids=set(); bins=[[],[],[]]; ranges=[]
    start=1048576+int(hashlib.sha256((SEED+cat).encode()).hexdigest()[:8],16)%2097152
    for offset in (start,0):
        for attempt in range(2):
            try:
                lines,meta=get_range(cat,offset); ranges.append(meta); break
            except Exception as e:
                if attempt: lines=[]; ranges.append({'range_start':offset,'error':str(e)})
                else: time.sleep(1)
        for line in lines:
            try: row=json.loads(line)
            except Exception: continue
            if row.get('word')!=cat or not row.get('recognized') or not isinstance(row.get('key_id'),str): continue
            d=row.get('drawing'); b=validate(d)
            if b is None: continue
            h=digest(d); k=row['key_id']
            if h in hashes or k in ids: continue
            hashes.add(h); ids.add(k); bins[b].append((digest([SEED,cat,k]),k,h,d))
        if sum(map(len,bins))>=34: break
    for b in bins:b.sort()
    ranked=[]
    while any(bins):
        for b in bins:
            if b: ranked.append(b.pop(0))
    if len(ranked)<34: raise ValueError(f'{cat}: only {len(ranked)} eligible unique')
    held=ranked[:4]; chosen=ranked[4:34]; combined=prior+[x[3] for x in chosen]
    assert len(set(map(digest,combined)))==len(combined)
    return cat,combined,{'legacy_count':len(prior),'selected':[{'key_id':x[1],'drawing_sha256':x[2]} for x in chosen],'held_out':[{'key_id':x[1],'drawing_sha256':x[2]} for x in held],'ranges':ranges,'selected_stroke_bins':dict(Counter(validate(x[3]) for x in chosen))}, [{'key_id':x[1],'drawing_sha256':x[2],'drawing':x[3]} for x in held]
with concurrent.futures.ThreadPoolExecutor(max_workers=max(1,min(args.workers,8))) as pool:
    futures={pool.submit(build,c):c for c in labels}; bank={}; provenance={}; holdout={}; errors=[]
    for fut in concurrent.futures.as_completed(futures):
        try:
            c,s,m,h=fut.result()
            bank[c]=s; provenance[c]=m; holdout[c]=h
        except Exception as e: errors.append(f'{futures[fut]}: {e}')
        if (len(bank)+len(errors))%20==0: print(f'{len(bank)} categories, {len(errors)} errors',flush=True)
if errors: raise SystemExit('\n'.join(errors))
assert len(bank)==345
bank={c:bank[c] for c in labels}
raw=json.dumps(bank,separators=(',',':')).encode()
blob=gzip.compress(raw,compresslevel=9,mtime=0)
holdout_blob=gzip.compress(json.dumps({c:holdout[c] for c in labels},separators=(',',':')).encode(),compresslevel=9,mtime=0)
manifest={'version':2,'source':'https://github.com/googlecreativelab/quickdraw-dataset','data':'https://storage.googleapis.com/quickdraw_dataset/full/simplified/','attribution':'Quick, Draw! Dataset by Google, Inc.','license':'https://creativecommons.org/licenses/by/4.0/','changes':'Simplified strokes selected by geometric bounds, recognized=true and deterministic stroke-count stratification; retained previous curated samples in their existing order. This is not verified human recognition accuracy. Holdout is disjoint from this bank, not known to be disjoint from the incumbent model training data.','base_bank_sha256':hashlib.sha256(pathlib.Path(args.legacy).read_bytes()).hexdigest(),'bank_sha256':hashlib.sha256(blob).hexdigest(),'holdout_sha256':hashlib.sha256(holdout_blob).hexdigest(),'new_count':345*30,'total':sum(map(len,bank.values())),'holdout_count':345*4,'categories':{c:provenance[c] for c in labels}}
for name,data in [(args.out,blob),(args.holdout,holdout_blob)]:
    pathlib.Path(name).write_bytes(data)
pathlib.Path(args.manifest).write_text(json.dumps(manifest,separators=(',',':'))+'\n')
print(f"{manifest['total']} sketches, {manifest['new_count']} added, bytes={len(blob)}, SHA256={manifest['bank_sha256']}",flush=True)
