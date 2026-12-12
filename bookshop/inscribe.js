/* Runs on the reader's device. The network only supplies the undecorated instrumental.
   Draw the private phrase in a band of very quiet sine tones and measure it with an FFT.
   Release the composition buffers after sending the finished audio back to the player. */
'use strict'
const lo=7200,hi=10700,rowCount=124,rate=44100
const start=[.5,55],duration=[10,12],W=604,H=120
function sound(mask,seconds){
  const buffer=new Float32Array(seconds*rate)
  const cycle=new Float32Array(rate+1)
  let seed=987
  for(let i=0;i<rowCount;i++){
    const pitch=Math.round(lo+(hi-lo)*i/(rowCount-1))
    seed=seed*16807%2147483647
    const phase=seed/2147483647*2*Math.PI
    for(let j=0;j<rate;j++)cycle[j]=Math.sin((2*Math.PI*pitch/rate)*j+phase)
    const offset=(rowCount-i-1)*W
    let l=0
    for(let k=0;k<W-1;k++){
      const a=mask[offset+k],b=mask[offset+k+1]
      const r=Math.round((k+1)*buffer.length/(W-1))
      if(a!==0||b!==0){
        const inc=(b-a)/(r-l)
        for(let j=l;j<r;j++)buffer[j]+=(a+inc*(j-l))*cycle[j%rate]
      }
      l=r
    }
  }
  let energy=0
  for(const v of buffer)energy+=v*v
  const gain=Math.pow(10,-72/20)/Math.sqrt(Math.max(.001,energy/buffer.length))
  for(let i=0;i<buffer.length;i++)buffer[i]*=gain*Math.min(1,i/1800,(buffer.length-i-1)/1800)
  return buffer
}
function readBand(getAt){
  const N=4096,n0=Math.ceil(lo*N/rate),n1=Math.floor(hi*N/rate)
  const re=new Float32Array(N),im=new Float32Array(N),window=new Float32Array(N)
  const freq=new Float32Array(n1+1),flip=new Uint16Array(N)
  const cs=new Float32Array(N/2),sn=new Float32Array(N/2)
  const a=new Float32Array(W*H)
  for(let i=0;i<N;i++){
    window[i]=.5-.5*Math.cos(2*Math.PI*i/(N-1))
    let t=i,j=0
    for(let k=0;k<12;k++){j=(j<<1)|(t&1);t>>=1}
    flip[i]=j
    if(i<N/2){cs[i]=Math.cos(-2*Math.PI*i/N);sn[i]=Math.sin(-2*Math.PI*i/N)}
  }
  let peak=0
  for(let x=0;x<W;x++){
    const center=getAt(x/W).center,input=getAt(x/W).input
    for(let j=0;j<N;j++){
      re[flip[j]]=(input[center-N/2+j]||0)*window[j];im[flip[j]]=0
    }
    for(let step=1;step<N;step*=2){
      const block=step*2,jump=N/block
      for(let j=0;j<N;j+=block){
        for(let k=j,o=0;k<j+step;k++,o+=jump){
          const h=k+step,rr=re[h]*cs[o]-im[h]*sn[o],ii=im[h]*cs[o]+re[h]*sn[o]
          re[h]=re[k]-rr;im[h]=im[k]-ii;re[k]+=rr;im[k]+=ii
        }
      }
    }
    for(let i=n0;i<=n1;i++)freq[i]=Math.sqrt(re[i]*re[i]+im[i]*im[i])
    for(let y=0;y<H;y++){
      const q=n1-y*(n1-n0)/(H-1),b=Math.floor(q)
      const v=Math.max(freq[b],freq[b+1]||0,(freq[b-1]||0)*.66)
      a[y*W+x]=v;peak=Math.max(peak,v)
    }
  }
  // An isolated attack in the original music must not set the display's dynamic range.
  const bins=new Uint32Array(1000)
  for(const v of a)bins[Math.min(999,Math.floor(999*v/Math.max(peak,.00001)))]++
  let ceiling=.00001,total=0
  for(let i=999;i>=0;i--){total+=bins[i];if(total>a.length*.02){ceiling=Math.max(peak*i/999,.00001);break}}
  const bytes=new Uint8Array(W*H/2)
  for(let i=0;i<a.length;i++){
    const v=Math.round(15*Math.pow(Math.min(1,Math.max(0,(a[i]/ceiling-.08)/.91)),.79))
    if(i%2)bytes[i>>1]|=v;else bytes[i>>1]=v<<4
  }
  let s=''
  for(let j=0;j<bytes.length;j+=2048)s+=String.fromCharCode(...bytes.subarray(j,j+2048))
  return btoa(s)
}
function encodeWav(L,R){
  let data=new ArrayBuffer(44+4*L.length),v=new DataView(data)
  function str(start,s){for(let i=0;i<s.length;i++)v.setUint8(start+i,s.charCodeAt(i))}
  str(0,'RIFF');v.setUint32(4,data.byteLength-8,true);str(8,'WAVEfmt ');v.setUint32(16,16,true)
  v.setUint16(20,1,true);v.setUint16(22,2,true);v.setUint32(24,rate,true);v.setUint32(28,rate*4,true)
  v.setUint16(32,4,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,4*L.length,true)
  for(let i=0;i<L.length;i++){
    v.setInt16(44+4*i,Math.round(32767*Math.max(-1,Math.min(1,L[i]))),true)
    v.setInt16(46+4*i,Math.round(32767*Math.max(-1,Math.min(1,R[i]))),true)
  }
  return data
}
onmessage=e=>{
  let {masks,L,R}=e.data
  const layers=masks.map((mask,i)=>{
    const w=sound(mask,duration[i])
    if(L&&R){
      const shift=start[i]*rate
      for(let j=0;j<w.length;j++){L[shift+j]+=w[j];R[shift+j]+=w[j]}
    }
    // This layer is the exact signal added to the left and right channels.
    return readBand(t=>({center:Math.round(w.length*t),input:w}))
  })
  const wav=L&&R?encodeWav(L,R):null
  postMessage({spectra:{width:W,height:H,layers},wav},wav?[wav]:[])
  close()
}

