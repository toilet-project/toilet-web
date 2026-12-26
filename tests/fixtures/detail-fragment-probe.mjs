// Included only by the local integration harness. Not packaged/deployed.
const originFetch=globalThis.fetch
let originDetailReads=0
const sourceKey='public-toilets/v1/toilets/13448.json'
const operations={sourceReads:0,fragmentReads:0,fragmentWrites:0}

// Probe requests inspect the unwrapped bucket so they do not count themselves.
function observedBucket(bucket) {
  return new Proxy({}, {
    get(_, method) {
      const value = bucket[method]
      if (typeof value !== 'function') return value
      return (key, ...args) => {
        if (method === 'get' && key === sourceKey) operations.sourceReads++
        if (typeof key === 'string' && key.startsWith('toilet-content/')) {
          if (method === 'get' || method === 'head') operations.fragmentReads++
          if (method === 'put' || method === 'delete') operations.fragmentWrites++
        }
        return value.call(bucket, key, ...args)
      }
    },
  })
}

globalThis.fetch=(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input))
  if(url.hostname==='api.geupddong.com'&&url.pathname==='/api/v1/toilets/13448')originDetailReads++
  return originFetch.call(globalThis,input,init)
}
export default {async fetch(request,env,ctx){
  const url=new URL(request.url)
  if(url.pathname!=='/__local-cache-proof')return handler.fetch(request,{
    ...env,
    PUBLIC_TOILET_DATA_CACHE_R2:observedBucket(env.PUBLIC_TOILET_DATA_CACHE_R2),
    NEXT_INC_CACHE_R2_BUCKET:observedBucket(env.NEXT_INC_CACHE_R2_BUCKET),
  },ctx)
  if(url.hostname!=='127.0.0.1'||request.headers.get('x-local-proof')!==env.CACHE_REVALIDATION_SECRET)return new Response(null,{status:404})
  const bucket=env.PUBLIC_TOILET_DATA_CACHE_R2
  if(request.method==='POST'){
    const record=await(await bucket.get(sourceKey)).json()
    record.data.roadAddress='Cache boundary test address'
    for(const value of Object.values(record.data.translations||{}))value.roadAddress='Cache boundary test address'
    await bucket.put(sourceKey,JSON.stringify(record))
    return Response.json({updated:true})
  }
  const fragments=[],pages=[]
  let cursor
  do{
    const batch=await bucket.list({cursor})
    for(const item of batch.objects){
      if(item.key.startsWith('toilet-content/'))fragments.push(item.key)
      if(item.key.startsWith('incremental-cache/')){
        const value=await(await bucket.get(item.key)).json()
        if(value.type==='app'&&JSON.stringify(value).includes('data-detail-fragment'))pages.push(item.key)
      }
    }
    cursor=batch.truncated?batch.cursor:undefined
  }while(cursor)
  const object=await bucket.get(sourceKey),record=object?await object.json():null
  return Response.json({fragments,pages,operations,originDetailReads,
    source:object?{etag:object.etag,state:record.state,revision:record.revision}:null})
}}
