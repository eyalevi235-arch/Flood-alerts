const puppeteer=require('puppeteer-core');const fs=require('fs');
const axeSrc=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const URL_=process.argv[2];const OUT=process.argv[3];
const views=[['gate',null],['map','map'],['points','points'],['alerts','alerts'],['report','report'],['feedback','feedback'],['set','set']];
const extra=(process.argv[4]||'').split(',').filter(Boolean); // extra static pages
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox']});
 const res={};
 for(const [vn,vp] of [['phone',{width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true}],['desktop',{width:1366,height:768}]]){
  for(const [name,page_] of views){
   const p=await b.newPage();await p.setViewport(vp);
   await p.setRequestInterception(true);
   p.on('request',r=>{const u=r.url();if(/goatcounter|gc\.zgo\.at/.test(u))return r.abort();r.continue();});
   await p.goto(URL_,{waitUntil:'networkidle2',timeout:60000}).catch(()=>{});
   await new Promise(r=>setTimeout(r,2500));
   if(name!=='gate'){
     await p.evaluate(()=>{const g=document.getElementById('gate');if(g)g.hidden=true;});
     if(page_!=='map')await p.evaluate(pg=>{const bt=document.querySelector('nav button[data-p="'+pg+'"]');bt&&bt.click();},page_);
     await new Promise(r=>setTimeout(r,800));
   }
   await p.evaluate(axeSrc);
   const r=await p.evaluate(()=>axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']}}));
   const key=vn+'_'+name;
   res[key]={violations:r.violations.map(v=>({id:v.id,impact:v.impact,tags:v.tags.filter(t=>/^wcag2(a|aa)$|^wcag21a|best/.test(t)),help:v.help,nodes:v.nodes.length,targets:v.nodes.slice(0,6).map(n=>n.target.join(' ')+' | '+(n.failureSummary||'').split('\n').slice(1,2).join(''))})),incomplete:r.incomplete.length};
   await p.screenshot({path:`${OUT}/${key}.png`});
   await p.close();
  }
 }
 fs.writeFileSync(`${OUT}/axe.json`,JSON.stringify(res,null,1));
 await b.close();
 let tot={};
 for(const k in res){const n=res[k].violations.reduce((a,v)=>a+v.nodes,0);console.log(k,res[k].violations.length+' rules',n+' nodes');}
})();
