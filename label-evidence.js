'use strict';
(function(root){
  function modelVote(candidates){
    const groups=new Map();
    for(const c of candidates){
      if(!c.value||c.confidence<35)continue;
      const value=c.value.toUpperCase().replace(/\s+/g,' ').trim();
      if(!groups.has(value))groups.set(value,new Map());
      const group=groups.get(value);group.set(c.family,Math.max(group.get(c.family)||0,c.confidence));
    }
    const ranked=[...groups].map(([value,byFamily])=>({value,votes:[...byFamily.values()].filter(v=>v>=60).length,confidence:Math.max(...byFamily.values()),sum:[...byFamily.values()].reduce((a,b)=>a+b,0)})).sort((a,b)=>b.votes-a.votes||b.sum-a.sum);
    const strong=ranked.filter(r=>r.votes>=2);
    if(strong.length===1)return {value:strong[0].value,warning:'型号经过多种图像处理比对，仍请对照原图核对'};
    if(strong.length>1)return {value:'',error:'型号存在多个候选，请核对：'+strong.map(r=>r.value).join(' / ')};
    const clear=ranked.filter(r=>r.confidence>=85);
    if(clear.length===1)return {value:clear[0].value,warning:'型号仅有单一可靠识别结果，请核对原图'};
    return {value:'',error:ranked.length?'型号文字反光或候选不一致，请对照原图填写':'未识别到，请对照原图补充'};
  }
  // A barcode alone never implies SIM1/SIM2. Require an explicit nearby OCR
  // label and a uniquely matching digit sequence, not vertical ordering.
  function barcodeEvidence(lines,codes,validIMEI){
    const values=[...new Set(codes.filter(c=>c.isValid&&c.format==='Code128'&&validIMEI(c.text)).map(c=>c.text))],out=[];
    for(const line of lines){
      const labels=[...line.text.matchAll(/[I1l|]\s*M\s*E(?:\s*[I1l|])?\s*([12])\s*[:：.．]?/gi)];
      for(let i=0;i<labels.length;i++){
        const m=labels[i],tail=line.text.slice(m.index+m[0].length,labels[i+1]?.index??line.text.length);
        const digits=(tail.match(/^\s*([0-9][0-9 \-]{5,22})/)?.[1]||'').replace(/[ \-]/g,'');
        if(digits.length<6||digits.length>15)continue;
        const matches=values.filter(v=>v.includes(digits));
        if(matches.length===1)out.push({text:`IMEI${m[1]}: ${matches[0]}`,confidence:95,source:'barcode-crosscheck',partial:digits.length<15});
      }
    }
    return out;
  }
  function capacityEvidence(lines,width){
    const sizes=lines.filter(l=>!l.source&&l.pixelBox).map(l=>{const m=l.text.match(/^(\d+)\s*GB/i);return m?{line:l,value:Number(m[1])}:null;}).filter(Boolean),out=[];
    for(const ram of sizes.filter(s=>[2,3,4,6,8,12,16,18,24,32].includes(s.value)))for(const disk of sizes.filter(s=>[64,128,256,512,1024,2048].includes(s.value))){
      const a=ram.line.pixelBox,b=disk.line.pixelBox,ah=a.y1-a.y0,bh=b.y1-b.y0;
      if(ram.line.confidence<60||disk.line.confidence<60||b.x0<a.x1-10||b.x0-a.x1>width*.25)continue;
      if(Math.abs((a.y0+a.y1-b.y0-b.y1)/2)>Math.min(ah,bh)*.65)continue;
      out.push({text:`${ram.value}GB + ${disk.value}GB`,confidence:Math.min(ram.line.confidence,disk.line.confidence),source:'capacity-same-row'});
    }
    return out;
  }
  const api={modelVote,barcodeEvidence,capacityEvidence};root.LabelEvidence=api;if(typeof module!=='undefined')module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
