import assert from 'node:assert/strict';import test from 'node:test';import fs from 'node:fs';import path from 'node:path';import {Module,createRequire} from 'node:module';import ts from 'typescript';import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
const native=createRequire(import.meta.url),caseId='11111111-1111-4111-8111-111111111111',id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function load(file,mocks={}){file=path.resolve(file);const m=new Module(file);m.require=n=>n==='server-only'?{}:n==='@/lib/evidence-download'?load('src/lib/evidence-download.ts'):n==='./evidence-download-link'?load('src/app/cases/[slug]/evidence-download-link.tsx'):Object.hasOwn(mocks,n)?mocks[n]:native(n);m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX}}).outputText,file);return m.exports;}
const initial={id,case_id:caseId,title:'Original report',description:'Original description',source_name:null,source_reference:null,document_date:null,access_level:'member',is_published:true,is_sensitive:false,is_photographic_exhibit:false,sort_order:0,object_key:`cases/${caseId}/documents/original.pdf`,original_filename:'original.pdf',mime_type:'application/pdf',file_size_bytes:1234};
const body=(extra={})=>({caseId,title:initial.title,description:initial.description,sourceName:'',sourceReference:'',documentDate:'',accessLevel:'member',isPublished:true,isSensitive:false,sortOrder:0,objectKey:initial.object_key,originalFilename:initial.original_filename,mimeType:'application/pdf',fileSizeBytes:1234,...extra});
function apiFixture(role='admin',document={...initial}){const writes=[];const client={auth:{getClaims:async()=>({data:{claims:{sub:"synthetic-staff",aal:"aal2"}},error:null}),getUser:async()=>({data:{user:role===null?null:{id:'synthetic-staff'}},error:null})},from(table){const filters=[];let change=null,insert=false;const q={select(){return q},eq(k,v){filters.push([k,v]);return q},update(v){change=v;return q},insert(v){change=v;insert=true;return q},async maybeSingle(){if(table==='user_roles')return{data:{role},error:null};if(table==='cases')return{data:{id:caseId},error:null};return{data:filters.some(([k])=>k==='object_key')?null:document,error:null}},async single(){writes.push({insert,change});Object.assign(document,change);return{data:{id},error:null}}};return q}};return{client,writes,document,mocks:{'@/lib/supabase/server':{createClient:async()=>client},'@/lib/admin-content-access':load('src/lib/admin-content-access.ts',{'@/lib/supabase/admin':{supabaseAdmin:{}}})}};}
async function patch(f,extra){return load('src/app/api/case-documents/[documentId]/route.ts',f.mocks).PATCH(new Request('https://synthetic.invalid/api/case-documents/'+id,{method:'PATCH',body:JSON.stringify(body(extra))}),{params:Promise.resolve({documentId:id})});}
for(const role of ['admin','editor'])test(`${role} can classify and remove an existing PDF without reupload or deletion`,async()=>{const f=apiFixture(role);assert.equal((await patch(f,{isPhotographicExhibit:true})).status,200);assert.equal(f.document.is_photographic_exhibit,true);assert.equal(f.document.object_key,initial.object_key);assert.equal(f.document.mime_type,'application/pdf');assert.equal(f.document.title,initial.title);assert.equal(f.document.is_published,true);assert.equal(f.document.access_level,'member');assert.equal((await patch(f,{isPhotographicExhibit:false})).status,200);assert.equal(f.document.is_photographic_exhibit,false);assert(f.writes.every(w=>!w.insert&&!('object_key' in w.change)));});
test('older edit clients cannot implicitly clear a saved exhibit classification',async()=>{const f=apiFixture('editor',{...initial,is_photographic_exhibit:true});assert.equal((await patch(f,{})).status,200);assert.equal(f.document.is_photographic_exhibit,true);});
for(const [role,status]of [[null,401],['member',403]])test(`unauthorized classification is denied: ${role}`,async()=>{const f=apiFixture(role);assert.equal((await patch(f,{isPhotographicExhibit:true})).status,status);assert.equal(f.writes.length,0)});
test('classification accepts only booleans and only PDF records',async()=>{const f=apiFixture();assert.equal((await patch(f,{isPhotographicExhibit:'true'})).status,400);assert.equal(f.writes.length,0);const other=apiFixture('admin',{...initial,mime_type:'image/png'});assert.equal((await patch(other,{isPhotographicExhibit:true})).status,400);});
for(const flag of [undefined,false,true])test(`upload classification default/explicit ${flag}`,async()=>{const f=apiFixture();const extra=flag===undefined?{}:{isPhotographicExhibit:flag};const r=await load('src/app/api/case-documents/route.ts',f.mocks).POST(new Request('https://synthetic.invalid',{method:'POST',body:JSON.stringify(body(extra))}));assert.equal(r.status,201);assert.equal(f.document.is_photographic_exhibit,flag===true);});
function stateHarness(file,props){const values=[];let at=0;const mock={...React,useState(v){const i=at++;if(!(i in values))values[i]=v;return[values[i],v=>values[i]=typeof v==='function'?v(values[i]):v]},useMemo:f=>f(),useCallback:f=>f,useRef:()=>({current:null}),useEffect:()=>{}};const Component=load(file,{'react':mock,'next/navigation':{useRouter:()=>({push(){},refresh(){}})},'next/link':{__esModule:true,default:({children,...p})=>React.createElement('a',p,children)}}).default;return{values,render(){at=0;return Component(props)}};}
function nodes(t){return!t||typeof t!=='object'?[]:[t,...React.Children.toArray(t.props?.children).flatMap(nodes)]}
function exhibitCheckbox(tree){const label=nodes(tree).find(n=>n.type==='label'&&renderToStaticMarkup(n).includes('Classify as a photographic PDF exhibit'));assert(label);return nodes(label).find(n=>n.type==='input')}
test('upload checkbox is unchecked by default',()=>{const f=stateHarness('src/app/admin/cases/[id]/documents/new/DocumentUploadForm.tsx',{caseId});assert.equal(exhibitCheckbox(f.render()).props.checked,false)});
test('edit checkbox reflects persisted classification and sends the changed value',async t=>{const f=stateHarness('src/app/admin/cases/[id]/documents/[documentId]/edit/edit-document-form.tsx',{caseId,documentRecord:{...initial,is_photographic_exhibit:true}});assert.equal(exhibitCheckbox(f.render()).props.checked,true);exhibitCheckbox(f.render()).props.onChange({target:{checked:false}});let sent;t.mock.method(globalThis,'fetch',async(_url,opts)=>{sent=JSON.parse(opts.body);return{ok:true,json:async()=>({documentId:id})}});await f.render().props.onSubmit({preventDefault(){}});assert.equal(sent.isPhotographicExhibit,false);assert.equal(sent.title,initial.title);assert(!('objectKey'in sent));});
const counts=load('src/lib/case-image-count.ts');for(const n of [0,1,3])test(`atomic separate counts include ${n} exhibits`,async()=>{const session={rpc(name){assert.equal(name,'get_published_case_visual_counts');const q={select(cols){assert.equal(cols,'case_id,image_count,photographic_exhibit_count');return q},eq(k,v){assert.equal(k,'case_id');assert.equal(v,caseId);return q},maybeSingle:async()=>({data:{case_id:caseId,image_count:12,photographic_exhibit_count:n},error:null})};return q}};assert.deepEqual(await counts.loadPublishedCaseVisualCounts(session,caseId),{imageCount:12,exhibitCount:n})});
for(const row of [null,{case_id:caseId,image_count:0},{case_id:caseId,image_count:0,photographic_exhibit_count:-1}])test(`failed/partial visual count remains unknown: ${JSON.stringify(row)}`,async()=>{const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:row,error:null})};assert.equal(await counts.loadPublishedCaseVisualCounts({rpc:()=>q},caseId),null)});
const galleryProps={links:{signIn:"/login",membership:"/membership"},caseId,publishedImageCount:0,publishedExhibitCount:1};
test('exhibit-only case offers collection but no PDF metadata or preview before acknowledgment',()=>{const f=stateHarness('src/app/cases/[slug]/case-image-gallery.tsx',galleryProps);const html=renderToStaticMarkup(f.render());assert(html.includes('photographic PDF exhibit'));assert(html.includes('Open evidence collection →'));assert(!/<iframe|<embed|<img\b/.test(html));assert(!html.includes('/api/public/case-documents/'));});
test('both zero remains empty; either count unknown is unavailable',()=>{for(const [a,b]of [[0,0],[null,0],[0,null]]){const f=stateHarness('src/app/cases/[slug]/case-image-gallery.tsx',{caseId,publishedImageCount:a,publishedExhibitCount:b});const html=renderToStaticMarkup(f.render());assert(!html.includes('Open evidence collection →'));assert(html.includes(a===0&&b===0?'No photographic evidence is currently available':'could not be verified'));}});
test('acknowledgment reveals exhibit link to original document endpoint without a preview',async t=>{const f=stateHarness('src/app/cases/[slug]/case-image-gallery.tsx',galleryProps);t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({images:[],photographicExhibits:[{id,title:'Fixture exhibit',description:null,canDownload:true}],restrictedExhibitCount:0,signedIn:true,hasCaseAccess:true,restrictedImageCount:0})}));await nodes(f.render()).find(n=>n.type==='button'&&n.props['aria-describedby']).props.onClick();const html=renderToStaticMarkup(f.render());assert(html.includes('View exhibit PDF'));assert(html.includes('/api/public/case-documents/'+id));assert(html.includes('/api/public/case-documents/'+id+'?download=1'));assert(html.includes('Fixture exhibit'));assert(!/<iframe|<embed|<object|<img\b/.test(html));});
const documentAccess = load('src/lib/case-document-access.ts');

function galleryApi({ strategy = 'members_only', source = 'none', signedIn = true,
  title = 'Assigned exhibit title', lookupError = null, failAccess = false,
  parentStatus = 'published', exhibitCaseId = caseId } = {}) {
  const calls = [];
  const parent = { id: caseId, case_status: parentStatus, published_at: '2026-10-26T12:00:00Z', recording_access_strategy: strategy };
  const eligible = source !== 'none';
  const catalogRow = { id, case_id: exhibitCaseId, title: 'STALE PRIVATE TITLE',
    description: 'PRIVATE DESCRIPTION', is_sensitive: true, access_level: 'member' };
  function from(table, rows, error = null) {
    calls.push({ table, rows: [] });
    const call = calls.at(-1);
    const query = {
      select(columns) { call.columns = columns; return query; },
      eq(key, value) { call.rows.push(['eq', key, value]); return query; },
      in(key, values) { call.rows.push(['in', key, values]); return query; },
      order() { return query; },
      maybeSingle: async () => ({ data: rows[0] ?? null, error }),
      then(resolve, reject) {
        if (error === 'transport') return Promise.reject(new Error('PRIVATE TRANSPORT ERROR')).then(resolve, reject);
        return Promise.resolve({ data: error ? null : rows, error }).then(resolve, reject);
      },
    };
    return query;
  }
  const route = load('src/app/api/public/case-images/route.ts', {
    '@/lib/supabase/admin': { supabaseAdmin: { from(table) {
      if (table === 'cases') return from(table, [parent]);
      if (table === 'case_documents') return from(table, [{ id, title }], lookupError);
      assert.equal(table, 'case_images');
      return from(table, []);
    } } },
    '@/lib/supabase/server': { createClient: async () => ({ from(table) {
      assert.equal(table, 'public_case_photographic_exhibit_catalog');
      return from(table, [catalogRow]);
    } }) },
    '@/lib/case-document-access': documentAccess,
    '@/lib/case-access': {
      loadCaseAccess: async () => {
        if (failAccess) throw new Error('PRIVATE ACCESS ERROR');
        return { eligible, signedIn, source };
      },
      publicCaseMedia: () => false,
    },
  });
  return {
    calls,
    response: route.POST(new Request('https://synthetic.invalid', {
      method: 'POST', body: JSON.stringify({ caseId }),
    })),
  };
}

for (const { label, options, expected, status = 200, lookup = false } of [
  { label: 'anonymous public showcase', options: { strategy: 'fully_free', signedIn: false },
    expected: { id, title: 'Sensitive document', description: null } },
  { label: 'signed-in public showcase without a membership', options: { strategy: 'fully_free' },
    expected: { id, title: 'Sensitive document', description: null } },
  { label: 'anonymous members-only case', options: { signedIn: false } },
  { label: 'free account on a members-only case', options: {} },
  ...['subscription', 'admin'].map(source => ({ label: source, options: { source }, lookup: true,
    expected: { id, title: 'Assigned exhibit title', description: null, canDownload: true } })),
  ...[{ title: ' ' }, { lookupError: { message: 'PRIVATE LOOKUP ERROR' } }, { lookupError: 'transport' }]
    .map((options, index) => ({ label: ['blank title', 'lookup error', 'transport failure'][index],
      options: { source: 'subscription', ...options }, lookup: true,
      expected: { id, title: 'Sensitive document', description: null, canDownload: true } })),
  { label: 'different case exhibit', options: { source: 'subscription', exhibitCaseId: 'other-case' } },
  { label: 'unpublished parent', options: { parentStatus: 'draft', source: 'subscription' }, status: 404 },
  { label: 'authorization failure on public showcase', options: { strategy: 'fully_free', failAccess: true }, status: 500 },
]) {
  test(`exhibit title: ${label}`, async () => {
    const f = galleryApi(options);
    const response = await f.response;
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const body = await response.json();
    assert.doesNotMatch(JSON.stringify(body), /PRIVATE|object_key|source_reference/);
    if (status === 200) {
      assert.deepEqual(body.photographicExhibits, expected ? [expected] : []);
      assert.equal(body.restrictedExhibitCount, expected || options.exhibitCaseId ? 0 : 1);
    } else {
      assert(!Object.hasOwn(body, 'photographicExhibits'));
    }
    const titleQueries = f.calls.filter(call => call.table === 'case_documents');
    assert.equal(titleQueries.length, Number(lookup));
    if (lookup) assert.deepEqual(titleQueries[0], { table: 'case_documents', columns: 'id,title',
      rows: [['eq', 'case_id', caseId], ['eq', 'is_published', true], ['in', 'id', [id]]] });
  });
}
test('visual counts fail closed on a database error or transport failure',async()=>{const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:{case_id:caseId,image_count:1,photographic_exhibit_count:1},error:{message:'Fixture failure'}})};assert.equal(await counts.loadPublishedCaseVisualCounts({rpc:()=>q},caseId),null);assert.equal(await counts.loadPublishedCaseVisualCounts({rpc(){throw Error('Fixture unavailable')}},caseId),null)});
test('exhibit catalog failure cannot be presented as an empty collection',async()=>{const builder=(data,error=null)=>{const q={select(){return q},eq(){return q},order(){return q},maybeSingle:async()=>({data,error}),then:(a,b)=>Promise.resolve({data,error}).then(a,b)};return q};const f=load('src/app/api/public/case-images/route.ts',{'@/lib/supabase/admin':{supabaseAdmin:{from:t=>builder(t==='cases'?{id:caseId,recording_access_strategy:'fully_free'}:[])}},'@/lib/supabase/server':{createClient:async()=>({from:()=>builder(null,{message:'Fixture unavailable'})})},'@/lib/case-document-access':{publishedCaseIsAvailable:()=>true},'@/lib/case-access':{loadCaseAccess:async()=>({eligible:false,signedIn:false,source:'none'}),publicCaseMedia:()=>false}});const r=await f.POST(new Request('https://synthetic.invalid',{method:'POST',body:JSON.stringify({caseId})}));assert.equal(r.status,503);assert(r.headers.get('Cache-Control').includes('no-store'));assert(!('photographicExhibits'in await r.json()));});
test('a failed acknowledgment retains the advisory and hides PDF links',async t=>{const f=stateHarness('src/app/cases/[slug]/case-image-gallery.tsx',galleryProps);t.mock.method(globalThis,'fetch',async()=>({ok:false,json:async()=>({error:'Fixture unavailable'})}));await nodes(f.render()).find(n=>n.type==='button'&&n.props['aria-describedby']).props.onClick();const html=renderToStaticMarkup(f.render());assert(html.includes('WARNING: GRAPHIC CONTENT'));assert(html.includes('Fixture unavailable'));assert(!html.includes('/api/public/case-documents/'));});
