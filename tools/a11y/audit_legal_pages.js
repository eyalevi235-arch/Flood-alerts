const puppeteer=require('puppeteer-core');const fs=require('fs');
const axeSrc=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const BASE=process.argv[2],OUT=process.argv[3];
(async()=>{const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
for(const f of ['accessibility','privacy','terms','credits']){for(const [vn,vp] of [['phone',{width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true}],['desktop',{width:1366,height:768}],['w320',{width:320,height:640,deviceScaleFactor:2,isMobile:true,hasTouch:true}]]){
 const p=await b.newPage();await p.setViewport(vp);await p.goto(`${BASE}${f}.html`,{waitUntil:'networkidle0'});
 await p.evaluate(axeSrc);const r=await p.evaluate(()=>axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','best-practice']}}));
 const ov=await p.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth);
 console.log(f,vn,'violations',r.violations.map(v=>v.id+':'+v.nodes.length).join(',')||0,'hscroll',ov);
 await p.screenshot({path:`${OUT}/${f}_${vn}.png`,fullPage:vn==='phone'});await p.close();}}
await b.close();})();
