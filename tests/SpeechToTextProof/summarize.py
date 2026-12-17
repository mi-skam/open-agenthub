"""Table per configuration: mean latency per clip length (both languages, all repeats) and mean WER per language."""
import json,collections,sys
d=collections.OrderedDict()
for l in open(sys.argv[1] if len(sys.argv)>1 else "results.jsonl"):
    r=json.loads(l); d.setdefault(r["label"],[]).append(r)
print(f"{'config':30s} {'5s':>6s} {'10s':>6s} {'20s':>6s} | {'WER de':>6s} {'WER en':>6s}")
for k,v in d.items():
    lat={L:[x for r in v if r['clip'].split('-')[1]==L for x in r['lat']] for L in ('5','10','20')}
    m=lambda a: sum(a)/len(a) if a else float('nan')
    wer={g:m([r['wer'] for r in v if r['clip'][:2]==g]) for g in ('de','en')}
    print(f"{k:30s} {m(lat['5']):6.2f} {m(lat['10']):6.2f} {m(lat['20']):6.2f} | {wer['de']:6.3f} {wer['en']:6.3f}")
