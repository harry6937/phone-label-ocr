'use strict';
(function() {
  const workerURL=new URL('./heic-worker.js?v=20261214-1',document.currentScript.src);
  let tail=Promise.resolve();
  async function isHeic(blob,filename='') {
    if(/\.hei[cf]$/i.test(filename)||/^image\/(heic|heif)(-sequence)?$/i.test(blob.type))return true;
    const header=new Uint8Array(await blob.slice(0,256).arrayBuffer());
    const text=new TextDecoder().decode(header);
    if(text.slice(4,8)!=='ftyp')return false;
    const brands=[];
    for(let i=8;i+4<=header.length;i+=4)if(i!==12)brands.push(text.slice(i,i+4));
    if(brands.some(b=>['avif','avis'].includes(b)))return false;
    return brands.some(b=>['heic','heix','hevc','hevx','heim','heis','hevm','hevs','mif1','msf1'].includes(b));
  }
  function convert(blob) {
    return new Promise((resolve,reject)=>{
      let worker,timer;
      const finish=(error,result)=>{clearTimeout(timer);worker?.terminate();error?reject(error):resolve(result);};
      try {
        worker=new Worker(workerURL,{type:'module'});
        timer=setTimeout(()=>finish(new Error('HEIC 转换超时，请重试或先转换为 JPG')),120000);
        worker.onmessage=({data})=>{
          if(data.error)return finish(new Error(data.error));
          if(!(data.blob instanceof Blob)||!data.blob.size||data.blob.type!=='image/jpeg')return finish(new Error('HEIC 转换未生成有效图片'));
          finish(null,data.blob);
        };
        worker.onerror=()=>finish(new Error('HEIC 转换组件加载失败，请刷新网页后重试'));
        worker.onmessageerror=()=>finish(new Error('HEIC 转换结果读取失败，请重试'));
        worker.postMessage({blob});
      } catch(error){finish(error);}
    });
  }
  async function prepare(blob,filename='') {
    if(!await isHeic(blob,filename))return blob;
    const task=tail.then(()=>{
      window.dispatchEvent(new CustomEvent('ocr-progress',{detail:'正在本地转换 HEIC 图片…'}));
      return convert(blob);
    });
    tail=task.catch(()=>{});
    return task;
  }
  window.BrowserImages={isHeic,prepare};
})();
