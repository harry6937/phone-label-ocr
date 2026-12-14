'use strict';
(function(root){
  const make=(w,h)=>{const c=document.createElement('canvas');c.width=Math.max(1,Math.ceil(w));c.height=Math.max(1,Math.ceil(h));return c;};
  const release=c=>{if(c)c.width=c.height=1;};
  function crop(source,box,pad=0){
    const x=Math.max(0,Math.floor(box.x0-pad)),y=Math.max(0,Math.floor(box.y0-pad));
    const w=Math.min(source.width-x,Math.ceil(box.x1+pad-x)),h=Math.min(source.height-y,Math.ceil(box.y1+pad-y));
    const c=make(w,h);c.getContext('2d').drawImage(source,x,y,w,h,0,0,w,h);return c;
  }
  function affine(source,a,b,c,d){
    const corners=[[0,0],[source.width,0],[0,source.height],[source.width,source.height]].map(([x,y])=>[a*x+c*y,b*x+d*y]);
    const left=Math.min(...corners.map(p=>p[0])),top=Math.min(...corners.map(p=>p[1]));
    const out=make(Math.max(...corners.map(p=>p[0]))-left,Math.max(...corners.map(p=>p[1]))-top),ctx=out.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,out.width,out.height);ctx.setTransform(a,b,c,d,-left,-top);ctx.drawImage(source,0,0);return out;
  }
  function rotate(source,degrees){const a=degrees*Math.PI/180;return affine(source,Math.cos(a),Math.sin(a),-Math.sin(a),Math.cos(a));}
  function bestAngle(points,w,h,horizontal){
    if(points.length<100)return 0;
    let best={score:0,angle:0};
    for(let deg=-25;deg<=25;deg+=.25){
      const a=deg*Math.PI/180,c=Math.cos(a),s=Math.sin(a),hist=new Float32Array(2*(w+h));
      for(const [x,y,sign] of points)hist[Math.round(horizontal?-x*s+y*c:x*c+y*s)+(horizontal?w:h)]+=sign;
      let score=0;for(let i=1;i<hist.length-1;i++){const v=hist[i-1]+2*hist[i]+hist[i+1];score+=v*v;}
      if(score>best.score)best={score,angle:deg};
    }
    return best.angle;
  }
  function straighten(source,codes){
    const mini=make(Math.min(1200,source.width),source.height*Math.min(1200,source.width)/source.width),ctx=mini.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(source,0,0,mini.width,mini.height);
    const pixels=ctx.getImageData(0,0,mini.width,mini.height),vertical=[],horizontal=[],scale=mini.width/source.width;
    const code=codes.find(c=>c.format==='Code128');let bounds=[0,0,mini.width,mini.height];
    if(code){const p=code.position,cx=(p.topLeft.x+p.topRight.x)/2*scale,cy=(p.topLeft.y+p.bottomLeft.y)/2*scale,bw=Math.hypot(p.topRight.x-p.topLeft.x,p.topRight.y-p.topLeft.y)*scale;bounds=[cx-bw*.55,cy-bw*.25,cx+bw*.55,cy+bw*.25];}
    const gray=(x,y)=>{const i=(y*mini.width+x)*4;return .299*pixels.data[i]+.587*pixels.data[i+1]+.114*pixels.data[i+2];};
    for(let y=Math.max(1,Math.floor(bounds[1]));y<Math.min(mini.height-1,bounds[3]);y++)for(let x=Math.max(1,Math.floor(bounds[0]));x<Math.min(mini.width-1,bounds[2]);x++){
      const dx=gray(x+1,y)-gray(x-1,y),dy=gray(x,y+1)-gray(x,y-1);
      if(Math.abs(dx)>85)vertical.push([x,y,dx>0?1:-1]);if(Math.abs(dy)>60)horizontal.push([x,y,dy>0?1:-1]);
    }
    const v=bestAngle(vertical,mini.width,mini.height,false),h=bestAngle(horizontal,mini.width,mini.height,true);release(mini);
    // An affine correction accommodates differently slanted text baselines and
    // barcode bars; refuse extreme shear when the edge estimate is unreliable.
    const ha=(Math.abs(h-v)<12?h:v)*Math.PI/180,va=v*Math.PI/180,den=Math.cos(ha-va);
    return {canvas:affine(source,Math.cos(va)/den,-Math.sin(ha)/den,Math.sin(va)/den,Math.cos(ha)/den),horizontal:ha*180/Math.PI,vertical:v};
  }
  function enhance(source,kind='threshold'){
    const out=make(source.width,source.height),ctx=out.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0);
    if(kind==='original')return out;
    const w=out.width,h=out.height,pix=ctx.getImageData(0,0,w,h),gray=new Float32Array(w*h),sum=new Float64Array((w+1)*(h+1));
    for(let y=0;y<h;y++){let acc=0;for(let x=0;x<w;x++){const i=y*w+x,j=i*4;gray[i]=pix.data[j]*.299+pix.data[j+1]*.587+pix.data[j+2]*.114;acc+=gray[i];sum[(y+1)*(w+1)+x+1]=sum[y*(w+1)+x+1]+acc;}}
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const l=Math.max(0,x-30),r=Math.min(w,x+31),t=Math.max(0,y-30),b=Math.min(h,y+31),mean=(sum[b*(w+1)+r]-sum[t*(w+1)+r]-sum[b*(w+1)+l]+sum[t*(w+1)+l])/((r-l)*(b-t)),i=y*w+x;
      const value=kind==='threshold'?(gray[i]<mean-9?0:255):Math.max(0,Math.min(255,255+(gray[i]-mean)*4));pix.data[i*4]=pix.data[i*4+1]=pix.data[i*4+2]=value;
    }
    ctx.putImageData(pix,0,0);return out;
  }
  root.LabelImage={make,release,crop,rotate,straighten,enhance};
})(window);
