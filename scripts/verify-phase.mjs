import { chromium } from 'playwright-core';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const b = await chromium.launch({ executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage();
await p.goto('http://127.0.0.1:5274/', { waitUntil: 'domcontentloaded' });
const out = await p.evaluate(async () => {
  const res = await fetch('/audio/track.mp3');
  const audio = await new OfflineAudioContext(1,1,48000).decodeAudioData(await res.arrayBuffer());
  const sr = audio.sampleRate, ch0 = audio.getChannelData(0), ch1 = audio.getChannelData(1);
  const n = ch0.length, mono = new Float32Array(n);
  for (let i=0;i<n;i++) mono[i] = (ch0[i]+ch1[i])*0.5;
  const hop = 512, frames = Math.floor(n/hop), env = new Float32Array(frames);
  for (let f=0; f<frames; f++) {
    let e=0; const base=f*hop;
    for (let i=1;i<hop;i++){ const d=mono[base+i]-mono[base+i-1]; if(d>0) e+=d*d; }
    env[f]=Math.sqrt(e/hop);
  }
  const smooth = new Float32Array(frames), W=16;
  for (let f=0;f<frames;f++){ let s=0,c=0; for(let k=-W;k<=W;k++){const j=f+k; if(j>=0&&j<frames){s+=env[j];c++;}} smooth[f]=Math.max(0,env[f]-s/c); }
  const fps = sr/hop, bpm = 120, period = fps*60/bpm;
  const score = (ph, fromSec, toSec) => {
    let sum=0,cnt=0;
    for (let bIdx=0;;bIdx++){
      const f = Math.round(ph + bIdx*period);
      const t = f/fps;
      if (t > toSec) break;
      if (t < fromSec) continue;
      let m=0; for(let k=-2;k<=2;k++) m=Math.max(m, smooth[f+k]??0);
      sum+=m; cnt++;
    }
    return cnt? sum/cnt : 0;
  };
  const res2 = { period: +period.toFixed(2), fps: +fps.toFixed(2), candidates: [] };
  for (const ph of [0.04*fps, 0.4465*fps]) {
    res2.candidates.push({
      offset: +(ph/fps).toFixed(4),
      quiet: +score(ph,0,16).toFixed(4),
      mid: +score(ph,20,60).toFixed(4),
      late: +score(ph,60,120).toFixed(4),
    });
  }
  // 全相位扫描 top5（20-110s）
  const scan = [];
  for (let i=0;i<64;i++){
    const ph = i/64*period;
    scan.push({ offset:+(ph/fps).toFixed(4), score:+score(ph,20,110).toFixed(4) });
  }
  scan.sort((a,b)=>b.score-a.score);
  res2.top = scan.slice(0,5);
  // 前 24 个落点的包络（用最佳相位）
  const bestPh = scan[0].offset*fps;
  const vals=[]; for(let i=0;i<24;i++){ const f=Math.round(bestPh+i*period); vals.push(+smooth[f].toFixed(3)); }
  res2.firstBeats = vals;
  return res2;
});
console.log(JSON.stringify(out,null,1));
await b.close();
