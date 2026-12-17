"""Send each clip the way DictationController does (multipart file/model/language) and report
latency and word error rate. usage: bench.py BASE_URL MODEL LABEL [repeats]"""
import json,sys,time,re,uuid,urllib.request,unicodedata,jiwer
base,model,label=sys.argv[1:4]; reps=int(sys.argv[4]) if len(sys.argv)>4 else 2
path=sys.argv[5] if len(sys.argv)>5 else "/v1/audio/transcriptions"
refs=json.load(open("clips/refs.json"))
def norm(s):
    s=unicodedata.normalize("NFC",s).lower()
    s=re.sub(r"[^\w\s]"," ",s)
    return " ".join(s.split())
def post(file,lang):
    b=uuid.uuid4().hex; data=open(file,"rb").read()
    parts=[(f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="speech.webm"\r\nContent-Type: audio/webm\r\n\r\n').encode()+data+b"\r\n"]
    for k,v in (("model",model),("language",lang)):
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    body=b"".join(parts)+f"--{b}--\r\n".encode()
    r=urllib.request.Request(base+path,data=body,headers={"Content-Type":"multipart/form-data; boundary="+b})
    t=time.time(); j=json.load(urllib.request.urlopen(r,timeout=300)); return time.time()-t,j["text"]
rows=[]
for k,v in refs.items():
    lang=k[:2]; lat=[]
    for i in range(reps): dt,text=post(v["file"],lang); lat.append(dt)
    w=jiwer.wer(norm(v["ref"]),norm(text))
    rows.append({"label":label,"clip":k,"dur":v["dur"],"lat":lat,"wer":round(w,3),"text":text.strip()})
    print(f"{label:28s} {k:9s} {v['dur']:5.1f}s  lat={' '.join(f'{x:5.2f}' for x in lat)}  WER={w:.2f}  {text.strip()[:90]}",flush=True)
with open("results.jsonl","a") as f:
    for r in rows: f.write(json.dumps(r,ensure_ascii=False)+"\n")
