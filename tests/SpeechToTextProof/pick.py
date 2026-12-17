import json,urllib.request,subprocess,re,os
idx=json.load(open("data/index.json"))
FF=os.path.expanduser("~/stt/ffmpeg")
def dur(p):
    o=subprocess.run([FF,"-i",p],capture_output=True,text=True).stderr
    h,m,s=re.search(r"Duration: (\d+):(\d+):([\d.]+)",o).groups(); return int(h)*3600+int(m)*60+float(s)
os.makedirs("data/raw",exist_ok=True)
sel={}
for lang in ("de","en"):
    cands=[]
    for it in idx[lang][:150]:
        p=f"data/raw/{lang}-{it['idx']}.ogg"
        if not os.path.exists(p): urllib.request.urlretrieve(it["src"],p)
        it["d"]=dur(p); it["p"]=p; cands.append(it)
    for target in (5,10,20):
        best=sorted(cands,key=lambda x:abs(x["d"]-target))[:2]
        sel[f"{lang}-{target}"]=[{"p":b["p"],"d":b["d"],"text":b["text"]} for b in best]
    print(lang,sorted(round(c["d"],1) for c in cands)[:5],sorted(round(c["d"],1) for c in cands)[-3:])
json.dump(sel,open("data/sel.json","w"),indent=1,ensure_ascii=False)
for k,v in sel.items(): print(k,[round(x["d"],1) for x in v])
