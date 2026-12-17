import json,urllib.request,sys
def rows(ds,cfg,split,off,n):
    u=f"https://datasets-server.huggingface.co/rows?dataset={ds}&config={cfg}&split={split}&offset={off}&length={n}"
    return json.load(urllib.request.urlopen(u))["rows"]
out={}
for lang,ds,cfg,split,tkey in [("de","facebook/multilingual_librispeech","german","test","transcript"),("en","openslr/librispeech_asr","clean","test","text")]:
    rs=[]
    for off in range(0,400,100): rs+=rows(ds,cfg,split,off,100)
    items=[]
    for r in rs:
        row=r["row"]; a=row["audio"][0]["src"]
        d=row.get("audio_duration") 
        items.append({"idx":r["row_idx"],"src":a,"text":row[tkey],"dur":d,"spk":row.get("speaker_id")})
    out[lang]=items
json.dump(out,open("data/index.json","w"))
print({k:len(v) for k,v in out.items()})
