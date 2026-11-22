// Main-thread breakdown via a devtools trace (mobile 4x throttle). Usage: URL=... node tests/trace.mjs
import { chromium } from '@playwright/test';
const URL = process.env.URL || 'http://localhost:4181/'; const VP = process.env.VP || 'mobile';
const vp = VP === 'mobile' ? { width: 390, height: 844, dpr: 2, m: true } : { width: 1920, height: 1080, dpr: 1, m: false };
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, isMobile: vp.m, hasTouch: vp.m });
const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
await p.addInitScript(() => { try { if (!sessionStorage.getItem('k')) { localStorage.clear(); sessionStorage.setItem('k', 1); } } catch {} });
await p.goto(URL); await p.waitForSelector('#splash.ready', { timeout: 60000 }); await p.evaluate(() => document.getElementById('play').click()); await p.waitForTimeout(2500);
if (process.env.SKIP) await p.evaluate(() => document.querySelector('[data-a="tut-skip"]')?.click());
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.THROTTLE || 4) });
const events = []; cdp.on('Tracing.dataCollected', e => events.push(...e.value));
const done = new Promise(r => cdp.once('Tracing.tracingComplete', r));
await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink,cc,gpu,toplevel,v8.execute', transferMode: 'ReportEvents' });
await p.waitForTimeout(4000); await cdp.send('Tracing.end'); await done;
// main renderer thread = thread with most RunTask/CrRendererMain
const names = events.filter(e => e.name === 'thread_name'); const tmap = new Map(names.map(e => [e.pid + ':' + e.tid, e.args.name]));
const agg = new Map();
for (const e of events) { if (e.ph !== 'X' || !e.dur) continue; const th = tmap.get(e.pid + ':' + e.tid) || '?'; const k = th + ' | ' + e.name; const o = agg.get(k) || { n: 0, ms: 0 }; o.n++; o.ms += e.dur / 1000; agg.set(k, o); }
const top = [...agg.entries()].filter(([k]) => !/ThreadControllerImpl::RunTask|RunTask$|MessageLoop|TaskQueueManager/.test(k)).sort((a, b) => b[1].ms - a[1].ms).slice(0, 40);
for (const [k, v] of top) console.log(v.ms.toFixed(0).padStart(7) + 'ms', String(v.n).padStart(5), k);
await b.close();
