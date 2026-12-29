import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {validateWorkerConfig, validateBuildPolicy, validateReleaseManifest, growthBuildFeature, validateGrowthRelease, indexNowReleaseFeature, validateIndexNowRelease, INDEXNOW_APPROVED_SCHEDULE} from '../scripts/worker-release-policy.mjs'
const preview = JSON.parse(await readFile(new URL('../wrangler.jsonc',import.meta.url)))
const production = JSON.parse(await readFile(new URL('../wrangler.production.jsonc',import.meta.url)))
const header = {headers:[{headers:[{key:'X-Robots-Tag',value:'noindex, nofollow'}]}]}
const none = {headers:[]}

test('growth release records the compiled build flag and rejects a different requested state',()=>{
  const compiled=value=>({config:{env:{NEXT_PUBLIC_GROWTH_ENABLED:value}}})
  assert.equal(growthBuildFeature(compiled('true'),'true'),true)
  assert.equal(growthBuildFeature(compiled('false'),undefined),false)
  assert.equal(growthBuildFeature(compiled('false'),'false'),false)
  assert.throws(()=>growthBuildFeature(compiled('false'),'true'))
  assert.throws(()=>growthBuildFeature(compiled('true'),'false'))
  assert.throws(()=>growthBuildFeature({},'true'))
  validateGrowthRelease({features:{memberGrowth:true}},true)
  validateGrowthRelease({features:{memberGrowth:false}},false)
  assert.throws(()=>validateGrowthRelease({features:{memberGrowth:false}},true))
  assert.throws(()=>validateGrowthRelease({features:{memberGrowth:'true'}},true))
  assert.throws(()=>validateGrowthRelease({},true))
})
test('preview retains its domain, storage and noindex',()=>{
  validateWorkerConfig(preview,'preview',{deploy:true})
  validateBuildPolicy(preview,'preview','false',header)
})
test('production candidate is isolated and undeployable',()=>{
  validateBuildPolicy(production,'production-candidate','true',none)
  assert.throws(()=>validateWorkerConfig(production,'production-candidate',{deploy:true}))
})

test('explicit private staging requires real storage and no version URL',()=>{
  validateWorkerConfig(production,'production-candidate',{deploy:true,stage:true})
  for(const change of [{preview_urls:true},{workers_dev:true},{routes:[{pattern:'geupddong.com',custom_domain:true}]},
    {d1_databases:[{...production.d1_databases[0],database_id:'00000000-0000-0000-0000-000000000000'}]}]) {
    assert.throws(()=>validateWorkerConfig({...production,...change},'production-candidate',{deploy:true,stage:true}))
  }
})

test('release manifest binds target, commit, config and build without granting approval',()=>{
  const commit='a'.repeat(40), hash='b'.repeat(64)
  const manifest={target:'production-candidate',sourceCommit:commit,configFile:'wrangler.production.jsonc',configSha256:hash,buildId:'build-1',appVersion:`${commit}-12-1-production-candidate`,indexable:true,deploymentApproved:false,
    features:{indexNow:indexNowReleaseFeature(production,'production-candidate')},runtime:{indexNowDispatchSha256:hash}}
  const check=m=>validateReleaseManifest(m,production,hash,'build-1',commit,'production-candidate')
  check(manifest)
  for(const change of [{target:'preview'},{sourceCommit:'c'.repeat(40)},{configFile:'wrangler.jsonc'},
    {configSha256:'changed'},{buildId:'different'},{appVersion:'different'},
    {appVersion:`${commit}-12-x-production-candidate`},{appVersion:`${commit}-12-1-production-candidate-extra`},
    {indexable:false},{deploymentApproved:true},{features:{}},{runtime:{}},
    {features:{indexNow:{...manifest.features.indexNow,durable:!manifest.features.indexNow.durable}}}]) assert.throws(()=>check({...manifest,...change}))
})
test('build/runtime mismatch or preview robots in candidate fails',()=>{
  assert.throws(()=>validateBuildPolicy(production,'production-candidate','false',none))
  assert.throws(()=>validateBuildPolicy(production,'production-candidate','true',header))
  assert.throws(()=>validateBuildPolicy(preview,'preview','false',none))
})
test('candidate cannot claim root or share preview cache',()=>{
  assert.throws(()=>validateWorkerConfig({...production,routes:[{pattern:'geupddong.com',custom_domain:true}]},'production-candidate'))
  assert.throws(()=>validateWorkerConfig({...production,r2_buckets:preview.r2_buckets},'production-candidate'))
  assert.throws(()=>validateWorkerConfig({...production,d1_databases:[{...production.d1_databases[0],database_id:preview.d1_databases[0].database_id}]},'production-candidate'))
  assert.throws(()=>validateWorkerConfig({...production,vars:{...production.vars,SHARED_TOILET_CACHE_ENABLED:'false'}},'production-candidate'))
  assert.throws(()=>validateWorkerConfig({...production,vars:{...production.vars,MAP_CELL_CACHE_ENABLED:'false'}},'production-candidate'))
})
test('no unexpected target, nested env, CPU upgrade or singular route',()=>{
  assert.throws(()=>validateWorkerConfig(preview,'typo'))
  for(const change of [{env:{}},{limits:{cpu_ms:1000}},{route:'geupddong.com/*'},
    {vars:{...preview.vars,SHARED_TOILET_CACHE_ENABLED:'true'}}]) assert.throws(()=>validateWorkerConfig({...preview,...change},'preview'))
})

test('preview notices use a dedicated database with no production binding',()=>{
  const store = preview.d1_databases.find(row=>row.binding==='ANNOUNCEMENTS_PREVIEW')
  assert.ok(store)
  assert.throws(()=>validateWorkerConfig({...production,d1_databases:[...production.d1_databases,store]},'production-candidate'))
  assert.throws(()=>validateWorkerConfig({...preview,d1_databases:preview.d1_databases.filter(row=>row!==store)},'preview'))
})

test('approved place search uses separate preview and production storage',()=>{
  const search = preview.d1_databases.find(row=>row.binding==='PLACE_SEARCH_D1')
  const tags = preview.d1_databases.find(row=>row.binding==='NEXT_TAG_CACHE_D1')
  assert.equal(preview.vars.PLACE_SEARCH_ENABLED,'true')
  assert.equal(preview.vars.PLACE_SEARCH_SCOPE,'preview')
  assert.ok(search)
  assert.notEqual(search.database_id,tags.database_id)
  assert.equal(production.vars.PLACE_SEARCH_ENABLED,'true')
  assert.equal(production.vars.PLACE_SEARCH_SCOPE,'production')
  const productionSearch = production.d1_databases.find(row=>row.binding==='PLACE_SEARCH_D1')
  assert.equal(productionSearch?.database_name,'geupddong-place-search-production')
  assert.notEqual(productionSearch?.database_id,search.database_id)
  assert.notEqual(productionSearch?.database_id,production.d1_databases.find(row=>row.binding==='NEXT_TAG_CACHE_D1')?.database_id)
})

test('Naver map is enabled in both approved targets',()=>{
  assert.equal(preview.vars.NAVER_MAP_ENABLED,'true')
  assert.equal(production.vars.NAVER_MAP_ENABLED,'true')
})

test('IndexNow is isolated from preview and enabled only in production',()=>{
  assert.equal(preview.vars.INDEXNOW_ENABLED,'false')
  assert.equal(production.vars.INDEXNOW_ENABLED,'true')
})

test('durable IndexNow requires a paired reviewed schedule and is forbidden in preview',()=>{
  const configured = {...production, vars:{...production.vars,INDEXNOW_OUTBOX_ENABLED:'true'},
    triggers:{crons:[INDEXNOW_APPROVED_SCHEDULE]}}
  validateWorkerConfig(configured,'production-candidate')
  assert.deepEqual(indexNowReleaseFeature(configured,'production-candidate'),
    {enabled:true,durable:true,cron:INDEXNOW_APPROVED_SCHEDULE,extendedChanges:true})
  for (const triggers of [undefined,{crons:[]},{crons:['* * * * *']},
    {crons:[INDEXNOW_APPROVED_SCHEDULE,INDEXNOW_APPROVED_SCHEDULE]},{crons:INDEXNOW_APPROVED_SCHEDULE},{other:[]}])
    assert.throws(()=>validateWorkerConfig({...configured,triggers},'production-candidate'))
  assert.throws(()=>validateWorkerConfig({...preview,vars:{...preview.vars,INDEXNOW_OUTBOX_ENABLED:'true'},
    triggers:configured.triggers},'preview'))
  assert.throws(()=>validateWorkerConfig({...preview,vars:{...preview.vars,INDEXNOW_ENABLED:'true'}},'preview'))
  assert.throws(()=>validateWorkerConfig({...production,vars:{...production.vars,INDEXNOW_OUTBOX_ENABLED:'false'},triggers:configured.triggers},'production-candidate'))
  assert.throws(()=>validateWorkerConfig({...production,vars:{...production.vars,INDEXNOW_OUTBOX_ENABLED:undefined}},'production-candidate'))
})

test('extended comparisons are production-only and cannot silently change across releases',()=>{
  const target = 'production-candidate', digest = 'c'.repeat(64)
  const withFlag = (config, value) => ({...config, vars:{...config.vars,INDEXNOW_EXTENDED_CHANGES_ENABLED:value}})
  const legacy = structuredClone(production)
  delete legacy.vars.INDEXNOW_EXTENDED_CHANGES_ENABLED
  const previous = {enabled:true,durable:true,cron:INDEXNOW_APPROVED_SCHEDULE}
  const manifest = {features:{indexNow:previous},runtime:{indexNowDispatchSha256:digest}}
  validateIndexNowRelease(manifest,legacy,target,digest)
  assert.equal(production.vars.INDEXNOW_EXTENDED_CHANGES_ENABLED,'true')
  assert.throws(()=>validateIndexNowRelease(manifest,production,target,digest),/artifact\/config mismatch/)
  const disabled = withFlag(production,'false')
  assert.deepEqual(indexNowReleaseFeature(disabled,target),{...previous,extendedChanges:false})
  assert.throws(()=>validateWorkerConfig(withFlag(preview,'true'),'preview'),/restricted to production/)
  assert.throws(()=>validateWorkerConfig({...production,vars:{...production.vars,INDEXNOW_OUTBOX_ENABLED:'false'},
    triggers:undefined},target),/requires durable/)
  for (const invalid of [true, false, 1, 'yes', '', null])
    assert.throws(()=>validateWorkerConfig(withFlag(production,invalid),target),/Invalid extended/)
})

test('global IndexNow pause is allowed without disabling cache services',()=>{
  const paused = {...production,vars:{...production.vars,INDEXNOW_ENABLED:'false',INDEXNOW_OUTBOX_ENABLED:'true'},
    triggers:{crons:[INDEXNOW_APPROVED_SCHEDULE]}}
  validateWorkerConfig(paused,'production-candidate')
  assert.equal(indexNowReleaseFeature(paused,'production-candidate').enabled,false)
  validateWorkerConfig({...production,vars:{...production.vars,INDEXNOW_ENABLED:'false'}},'production-candidate')
})

test('release feature and runtime digest must match the exact candidate without granting approval',()=>{
  const digest = 'd'.repeat(64), feature = indexNowReleaseFeature(production,'production-candidate')
  const manifest = {features:{indexNow:feature},runtime:{indexNowDispatchSha256:digest}}
  validateIndexNowRelease(manifest,production,'production-candidate',digest)
  assert.throws(()=>validateIndexNowRelease(manifest,production,'production-candidate','e'.repeat(64)))
  assert.throws(()=>validateIndexNowRelease({...manifest,runtime:{}},production,'production-candidate',digest))
  assert.throws(()=>validateIndexNowRelease({...manifest,features:{indexNow:{...feature,durable:!feature.durable}}},production,'production-candidate',digest))
  assert.throws(()=>validateIndexNowRelease(manifest,preview,'preview',digest))
})

test('approved production map filters cannot use preview snapshots or be silently disabled',()=>{
  assert.equal(preview.vars.MAP_FILTERS_ENABLED,'true')
  assert.equal(preview.vars.MAP_FILTER_PREVIEW_SOURCE_ENABLED,'true')
  assert.equal(production.vars.MAP_FILTERS_ENABLED,'true')
  assert.equal(production.vars.MAP_FILTER_PREVIEW_SOURCE_ENABLED,'false')
  for (const change of [{MAP_FILTERS_ENABLED:'false'},{MAP_FILTERS_ENABLED:undefined},
    {MAP_FILTER_PREVIEW_SOURCE_ENABLED:'true'},{MAP_FILTER_PREVIEW_SOURCE_ENABLED:undefined}])
    assert.throws(()=>validateWorkerConfig({...production,vars:{...production.vars,...change}},'production-candidate'))
})
