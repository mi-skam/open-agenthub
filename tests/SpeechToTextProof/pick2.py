import json,urllib.request,subprocess,re,os
FF=os.path.expanduser("~/stt/ffmpeg")
def dur(p):
    o=subprocess.run([FF,"-i",p],capture_output=True,text=True).stderr
    h,m,s=re.search(r"Duration: (\d+):(\d+):([\d.]+)",o).groups(); return int(h)*3600+int(m)*60+float(s)
rs=json.load(urllib.request.urlopen("https://datasets-server.huggingface.co/rows?dataset=PolyAI/minds14&config=de-DE&split=train&offset=0&length=100"))["rows"]
c=[]
for r in rs:
    row=r["row"]; p=f"data/raw/de5-{r['row_idx']}.wav"
    if not os.path.exists(p): urllib.request.urlretrieve(row["audio"][0]["src"],p)
    c.append({"p":p,"d":dur(p),"text":row["transcription"]})
best=sorted(c,key=lambda x:abs(x["d"]-5))[:2]
sel=json.load(open("data/sel.json")); sel["de-5"]=best
json.dump(sel,open("data/sel.json","w"),indent=1,ensure_ascii=False)
for b in best: print(round(b["d"],1),b["text"])
