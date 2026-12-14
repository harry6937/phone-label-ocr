'use strict';
(function(){
  let worker=null,language='',phase='',barcodeReady=false;
  const report=message=>window.dispatchEvent(new CustomEvent('ocr-progress',{detail:message}));
  async function deadline(task,ms=120000){let timer;try{return await Promise.race([task,new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error('识别超时，请重试或缩小图片')),ms))]);}finally{clearTimeout(timer);}}
  async function getWorker(lang='eng+chi_sim'){
    if(!window.Tesseract)throw new Error('OCR 引擎文件加载失败，请刷新网页');
    if(!worker){
      report('正在加载浏览器 OCR 引擎和中英文模型…');
      worker=await deadline(Tesseract.createWorker(['eng','chi_sim'],1,{
        workerPath:new URL('./worker.min.js',location.href).href,
        corePath:new URL('./',location.href).href,
        langPath:new URL('./',location.href).href.replace(/\/$/,''),workerBlobURL:false,
        logger:m=>{if(m.status==='recognizing text')report(`${phase} ${Math.round(m.progress*100)}%`);}
      }));language='eng+chi_sim';
    }
    if(language!==lang){await worker.reinitialize(lang==='eng'?['eng']:['eng','chi_sim']);language=lang;}
    return worker;
  }
  async function decode(blob){
    const url=typeof blob==='string'?blob:URL.createObjectURL(blob),image=new Image();
    try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('图片无法读取，请重新导入'));image.src=url;});return image;}
    finally{if(typeof blob!=='string')URL.revokeObjectURL(url);}
  }
  function canvasFor(image,max=4200){
    const scale=Math.min(1,max/Math.max(image.naturalWidth,image.naturalHeight)),c=LabelImage.make(image.naturalWidth*scale,image.naturalHeight*scale);
    c.getContext('2d').drawImage(image,0,0,c.width,c.height);return c;
  }
  async function thumbnail(blob){const c=canvasFor(await decode(blob),2200);try{return await new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(new Error('生成预览失败')),'image/jpeg',.9));}finally{LabelImage.release(c);}}
  async function scan(canvas,{psm='11',lang='eng+chi_sim',title='正在识别标签…',whitelist='',offsetX=0,offsetY=0}={}){
    phase=title;report(title);const active=await getWorker(lang);
    await active.setParameters({tessedit_pageseg_mode:psm,preserve_interword_spaces:'1',user_defined_dpi:'300',tessedit_char_whitelist:whitelist});
    const data=(await deadline(active.recognize(canvas,{}, {text:true,blocks:true}))).data;
    const move=b=>({x0:b.x0+offsetX,y0:b.y0+offsetY,x1:b.x1+offsetX,y1:b.y1+offsetY});
    const lines=(data.blocks||[]).flatMap(b=>(b.paragraphs||[]).flatMap(p=>p.lines||[])).map(l=>({text:l.text.trim(),confidence:l.confidence,pixelBox:move(l.bbox),words:(l.words||[]).map(w=>({text:w.text,confidence:w.confidence,pixelBox:move(w.bbox)}))}));
    return {lines,text:data.text,confidence:data.confidence};
  }
  async function barcodes(canvas){
    if(!window.ZXingWASM)return [];
    if(!barcodeReady){ZXingWASM.prepareZXingModule({overrides:{locateFile:path=>new URL('./'+path,location.href).href}});barcodeReady=true;}
    report('正在读取标签条码…');
    const pixels=canvas.getContext('2d',{willReadFrequently:true}).getImageData(0,0,canvas.width,canvas.height);
    return (await deadline(ZXingWASM.readBarcodes(pixels,{formats:['Code128','EAN13'],tryHarder:true,maxNumberOfSymbols:16,minLineCount:2}),30000)).filter(c=>c.isValid);
  }
  // Fuzzy brand spelling is used only to find pixels for another OCR pass;
  // it is never substituted into the extracted model value.
  const brand=/(?:xiaomi|red[mn][il1]?|poco|iphone|samsung|galaxy|huawei|honor|oppo|vivo|iqoo|realme|oneplus|小米|红米|华为|荣耀|一加)/i;
  function modelRegion(line){
    const words=line.words||[],start=words.findIndex(w=>brand.test(w.text));
    if(start<0){
      if(/IME|SN|GB|标准|认证|型号|电话/i.test(line.text))return null;
      const token=words.find(w=>/^[A-Z]{1,2}\d{1,3}$/i.test(w.text)&&w.pixelBox.y1-w.pixelBox.y0>45);
      if(!token)return null;
      const b=token.pixelBox,left=Math.max(0,b.x0-(b.x1-b.x0)*3);
      return {x0:left,y0:b.y0,x1:b.x1,y1:b.y1,lineBox:{...line.pixelBox,x0:left},bare:true};
    }
    const selected=[words[start]];
    // Keep the model with its brand; exclude the separate color column.
    if(!/\d/.test(words[start].text)&&words[start+1])selected.push(words[start+1]);
    for(let i=start+selected.length;i<words.length;i++){
      if(!/^(?:pro|max|plus|ultra|note|turbo|neo|ace|fe|lite|mini|[0-9]+[a-z]?)$/i.test(words[i].text))break;
      selected.push(words[i]);
    }
    return {x0:Math.min(...selected.map(w=>w.pixelBox.x0)),y0:Math.min(...selected.map(w=>w.pixelBox.y0)),x1:Math.max(...selected.map(w=>w.pixelBox.x1)),y1:Math.max(...selected.map(w=>w.pixelBox.y1)),lineBox:line.pixelBox};
  }
  async function readModel(full,region,rawLines){
    const source=LabelImage.crop(full,region,30),candidates=[];
    try{
      for(const family of ['original','threshold','original-small','threshold-small']){
        let input=source;
        if(family.endsWith('-small')){input=LabelImage.make(source.width*.5,source.height*.5);input.getContext('2d').drawImage(source,0,0,input.width,input.height);}
        const clean=LabelImage.enhance(input,family.split('-')[0]);if(input!==source)LabelImage.release(input);
        try{for(const degrees of [0,2,4,-2,-4]){
          const strip=LabelImage.make(clean.width+100,clean.height+150),ctx=strip.getContext('2d');
          ctx.fillStyle='white';ctx.fillRect(0,0,strip.width,strip.height);ctx.translate(strip.width/2,strip.height/2);ctx.rotate(degrees*Math.PI/180);ctx.drawImage(clean,-clean.width/2,-clean.height/2);
          try{
            const r=await scan(strip,{psm:'7',lang:'eng',title:'正在精读型号并比对…',whitelist:'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 +.-'});
            const parsed=PhoneFields.extract(r.lines),value=parsed.fields.model;
            const compact=value.toUpperCase().replace(/[^A-Z0-9]/g,'');
            const matched=r.lines.flatMap(l=>l.words).filter(w=>{const word=w.text.toUpperCase().replace(/[^A-Z0-9]/g,'');return word.length>=2&&compact.includes(word);});
            // Ignore unrelated border/color artifacts when scoring the actual
            // model words; do not raise the confidence of the model characters.
            const confidence=matched.length?Math.min(...matched.map(w=>w.confidence)):r.confidence;
            candidates.push({value,confidence,family});
            rawLines.push(...r.lines.map(l=>({...l,source:'model-'+family})));
          }finally{LabelImage.release(strip);}
        }}finally{LabelImage.release(clean);}
      }
    }finally{LabelImage.release(source);}
    return candidates;
  }
  async function recognize(blob){
    const started=performance.now(),original=canvasFor(await decode(blob)),owned=[original],raw=[],modelCandidates=[],warnings=[];
    let full=original,codes=[],geometry={horizontal:0,vertical:0},rotation=0;
    try{
      try{codes=await barcodes(full);}catch(e){warnings.push('条码读取暂不可用，本次使用文字识别，请核对 IMEI');}
      if(!codes.length){
        // Very tilted barcodes can be invisible to scan-line decoding. Use the
        // image's long edges to make a first correction, then look for codes.
        const first=LabelImage.straighten(full,[]);owned.push(first.canvas);
        try{const found=await barcodes(first.canvas);if(found.length){full=first.canvas;codes=found;geometry=first;}}catch{}
      }
      const orientation=codes.find(c=>c.format==='Code128')?.rotation||0;
      rotation=((Math.round(orientation/90)*90)%360+360)%360;
      if(rotation){full=LabelImage.rotate(full,-rotation);owned.push(full);try{codes=await barcodes(full);}catch{codes=[];}}
      if(!codes.length){
        const scale=Math.min(1,2200/Math.max(full.width,full.height)),small=LabelImage.make(full.width*scale,full.height*scale);
        small.getContext('2d').drawImage(full,0,0,small.width,small.height);
        let best={score:-1,degrees:0};
        try{for(const degrees of [0,90,270,180]){
          const probe=LabelImage.rotate(small,degrees);
          try{
            const r=await scan(probe,{title:'正在检查标签方向…'}),p=PhoneFields.extract(r.lines);
            const score=(p.fields.model?40:0)+(p.fields.memory?20:0)+['imei1','imei2'].filter(k=>PhoneFields.validIMEI(p.fields[k])).length*50;
            if(score>best.score)best={score,degrees};if(score>=60)break;
          }finally{LabelImage.release(probe);}
        }}finally{LabelImage.release(small);}
        if(best.degrees){full=LabelImage.rotate(full,best.degrees);owned.push(full);rotation=best.degrees;}
      }
      if(codes.some(c=>c.format==='Code128')){
        report('正在校正标签倾斜与透视…');geometry=LabelImage.straighten(full,codes);full=geometry.canvas;owned.push(full);
        try{codes=await barcodes(full);}catch{codes=[];}
      }
      const regions=[];
      for(const [fx,fy,fw,fh,psm] of [[0,0,.5,.5,'6'],[0,0,.5,.5,'11'],[.4,0,.6,.65,'11']]){
        const box={x0:Math.floor(full.width*fx),y0:Math.floor(full.height*fy),x1:Math.floor(full.width*(fx+fw)),y1:Math.floor(full.height*(fy+fh))};
        const tile=LabelImage.crop(full,box);
        try{
          const r=await scan(tile,{psm,title:'正在分区读取型号、容量与 IMEI…',offsetX:box.x0,offsetY:box.y0});raw.push(...r.lines);
          for(const line of r.lines){const region=modelRegion(line);if(region&&region.y1-region.y0>15&&(!region.bare||(region.y0<full.height*.5&&region.y1-region.y0>full.height*.018))&&!regions.some(b=>Math.abs(b.y0-region.y0)<40))regions.push(region);}
        }finally{LabelImage.release(tile);}
      }
      if(!regions.length||!codes.length){
        // Full-frame fallback covers labels placed outside the standard box areas.
        const r=await scan(full,{title:'正在检查整张标签…'});raw.push(...r.lines);
        for(const line of r.lines){const region=modelRegion(line);if(region&&(!region.bare||(region.y0<full.height*.5&&region.y1-region.y0>full.height*.018))&&!regions.some(b=>Math.abs(b.y0-region.y0)<40))regions.push(region);}
      }
      if(!codes.length){
        const prior=PhoneFields.extract(raw);
        if(['imei1','imei2'].some(k=>!PhoneFields.validIMEI(prior.fields[k]))){
          const scale=Math.min(1,2200/Math.max(full.width,full.height)),small=LabelImage.make(full.width*scale,full.height*scale);
          small.getContext('2d').drawImage(full,0,0,small.width,small.height);
          let fallback;try{fallback=await scan(small,{psm:'6',lang:'eng',title:'正在复核完整的 IMEI 数字…'});}finally{LabelImage.release(small);}
          const reread=PhoneFields.extract(fallback.lines);
          // A complete, checksum-valid reading can replace only an exact
          // truncated prefix; contradictory complete numbers remain conflicts.
          for(const k of ['imei1','imei2'])if(PhoneFields.validIMEI(reread.fields[k])&&prior.fields[k]&&prior.fields[k].length<15&&reread.fields[k].startsWith(prior.fields[k])){
            for(const line of raw){const item=PhoneFields.extract([line]);if(item.fields[k]===prior.fields[k])line.source='clipped-imei';}
          }
          raw.push(...fallback.lines);
        }
      }
      const layout=PhoneFields.extract(raw);
      if(layout.fields.model){const matching=raw.filter(l=>PhoneFields.extract([l]).fields.model===layout.fields.model);const confidence=Math.max(...matching.map(l=>l.confidence));if(confidence>=85)modelCandidates.push({value:layout.fields.model,confidence,family:'layout'});}
      for(const region of regions.slice(0,2)){
        modelCandidates.push(...await readModel(full,region,raw));
        // Capacity is usually below the model and may extend across the color
        // column. Read that wider area independently so reflection can be reduced.
        const line=region.lineBox,height=line.y1-line.y0;
        const box={x0:Math.max(0,line.x0-30),y0:Math.max(0,line.y0-30),x1:Math.min(full.width,Math.max(line.x1+70,line.x0+full.width*.34)),y1:Math.min(full.height,line.y0+height*3+60)};
        const area=LabelImage.crop(full,box);
        try{for(const family of ['original','threshold']){
          const clean=LabelImage.enhance(area,family);
          try{const r=await scan(clean,{psm:'6',lang:'eng',title:'正在增强反光的容量文字…'});raw.push(...r.lines.map(l=>({...l,source:'capacity'})));}finally{LabelImage.release(clean);}
        }}finally{LabelImage.release(area);}
      }
      let linked=LabelEvidence.barcodeEvidence(raw,codes,PhoneFields.validIMEI);
      if(new Set(linked.map(l=>l.text.slice(0,5))).size<2){
        const sorted=codes.filter(c=>c.format==='Code128').sort((a,b)=>a.position.topLeft.y-b.position.topLeft.y);
        for(const code of sorted.filter(c=>PhoneFields.validIMEI(c.text))){
          const points=Object.values(code.position),left=Math.min(...points.map(p=>p.x)),right=Math.max(...points.map(p=>p.x)),bottom=Math.max(...points.map(p=>p.y));
          const next=sorted.find(c=>c.position.topLeft.y>bottom+40),end=Math.min(full.height,bottom+Math.max(130,(right-left)*.18),next?next.position.topLeft.y+10:full.height);
          const strip=LabelImage.crop(full,{x0:Math.max(0,left-50),y0:Math.max(0,bottom-15),x1:Math.min(full.width,right+50),y1:end});
          try{const r=await scan(strip,{psm:'11',lang:'eng',title:'正在核对条码旁的 IMEI 编号…'});raw.push(...r.lines);}finally{LabelImage.release(strip);}
        }
        linked=LabelEvidence.barcodeEvidence(raw,codes,PhoneFields.validIMEI);
      }
      // Model enhancement alternatives are voted, not mixed as conflicting full
      // page OCR. Capacity alternatives retain the conservative parser rules.
      raw.push(...LabelEvidence.capacityEvidence(raw,full.width));
      const parsed=PhoneFields.extract(raw.filter(l=>!l.source?.startsWith('model-')&&l.source!=='clipped-imei')),fields={...parsed.fields},errors={...parsed.errors};
      const model=LabelEvidence.modelVote(modelCandidates);
      if(modelCandidates.length||regions.length){fields.model=model.value;if(model.value)delete errors.model;else errors.model=model.error;if(model.warning)warnings.push(model.warning);}
      const checked=PhoneFields.extract(linked);
      for(const key of ['imei1','imei2']){
        if(checked.fields[key]){
          if(fields[key]&&PhoneFields.validIMEI(fields[key])&&fields[key]!==checked.fields[key])errors[key]='文字与条码号码不一致，请人工核对';else delete errors[key];
          fields[key]=checked.fields[key];
        }else if(linked.some(l=>l.text.startsWith(key.toUpperCase())))errors[key]=checked.errors[key];
      }
      if(linked.some(l=>l.partial))warnings.push('部分 IMEI 文字不完整，已结合明确编号及唯一匹配条码恢复，请核对原图');
      const checks=PhoneFields.validate(fields);
      return {fields,errors:{...checks.errors,...errors},warnings:[...new Set([...parsed.warnings,...checks.warnings,...warnings])],
        ocr_lines:[...raw,...linked].map(l=>({text:l.text,confidence:l.confidence,source:l.source||'ocr'})),rotation,
        ocr_version:'2026-12-14-label-v2',elapsed_ms:Math.round(performance.now()-started),
        recognition_details:{deskew_horizontal:geometry.horizontal,deskew_vertical:geometry.vertical,barcode_verified:['imei1','imei2'].filter(k=>checked.fields[k]===fields[k]&&fields[k]),model_candidates:modelCandidates}};
    }catch(error){if(worker)await worker.terminate().catch(()=>{});worker=null;language='';throw error;}
    finally{for(const canvas of owned)LabelImage.release(canvas);}
  }
  window.BrowserOCR={thumbnail,recognize,version:'2026-12-14-label-v2'};
})();
