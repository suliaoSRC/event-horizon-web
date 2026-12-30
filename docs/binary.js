import {gunzipSync} from './vendor/gunzip.js'

// Static hosts may serve .bin unchanged. Decode exactly once, even if the
// HTTP server has already decompressed the stream on our behalf.
export async function binary(url,label){
  const r=await fetch(url)
  if(!r.ok)throw Error(label+'加载失败 · '+r.status)
  const bytes=new Uint8Array(await r.arrayBuffer())
  if(bytes[0]!==31||bytes[1]!==139)return bytes.buffer
  if(typeof DecompressionStream==='function'){
    const inflated=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Response(inflated).arrayBuffer()
  }
  return gunzipSync(bytes).buffer
}
