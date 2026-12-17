"""Re-encode the selected clips the way the composer's MediaRecorder sends them: webm/opus, mono."""
import json,subprocess,os
FF=os.path.expanduser("~/stt/ffmpeg")
sel=json.load(open("data/sel.json")); out={}
os.makedirs("clips",exist_ok=True)
for k,v in sel.items():
    for i,c in enumerate(v):
        name=f"clips/{k}-{i}.webm"
        subprocess.run([FF,"-y","-loglevel","error","-i",c["p"],"-ac","1","-ar","48000","-c:a","libopus","-b:a","32k",name],check=True)
        out[f"{k}-{i}"]={"file":name,"dur":round(c["d"],1),"ref":c["text"]}
json.dump(out,open("clips/refs.json","w"),indent=1,ensure_ascii=False)
