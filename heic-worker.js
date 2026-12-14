// Decoder from heic-to 1.6.7 (libheif 1.23.7), loaded only for HEIC/HEIF.
import buildLibheif from './libheif-1.23.7.js';

self.onmessage=async ({data:{blob}})=>{
  let lib,decoder,images,canvas;
  try {
    lib=await buildLibheif();
    decoder=new lib.HeifDecoder();
    images=decoder.decode(await blob.arrayBuffer());
    if(!images.length)throw new Error('文件损坏或不含可解码的 HEIC 图片');
    const image=images.find(item=>item.is_primary())||images[0];
    const width=image.get_width(),height=image.get_height();
    if(!width||!height||width*height>60000000)throw new Error('HEIC 图片尺寸无效或超过 6000 万像素，请缩小后重试');
    const pixels=new ImageData(width,height);
    for(let i=3;i<pixels.data.length;i+=4)pixels.data[i]=255;
    const decoded=await new Promise((resolve,reject)=>image.display(pixels,result=>result?resolve(result):reject(new Error('HEIC 像素解码失败'))));
    canvas=new OffscreenCanvas(width,height);
    canvas.getContext('2d').putImageData(decoded,0,0);
    const result=await canvas.convertToBlob({type:'image/jpeg',quality:.96});
    self.postMessage({blob:result});
  } catch(error) {
    self.postMessage({error:'HEIC 转换失败：'+(error?.message||String(error))});
  } finally {
    if(canvas)canvas.width=canvas.height=1;
    for(const image of images||[])image.free();
    if(decoder?.decoder)lib.heif_context_free(decoder.decoder);
  }
};
