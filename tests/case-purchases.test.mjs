import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import Stripe from "stripe";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
const native = createRequire(import.meta.url);
function load(file, mocks = {}) {
  const filename = path.resolve(file), instance = new Module(filename);
  instance.require = id => {
    if (id === "@/lib/case-purchase-pricing") return load("src/lib/case-purchase-pricing.ts");
    if (id === "@/lib/admin-content-access") return { hasVerifiedAdministrator: async () => false };
    if (id === "server-only") return {};
    if (id.endsWith(".module.css")) return { __esModule: true, default: {} };
    if (Object.hasOwn(mocks, id)) return mocks[id];
    if (id.startsWith("@/")) throw new Error("Unmocked import: " + id);
    return native(id);
  };
  instance._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, filename);
  return instance.exports;
}
const subscriptionSync = load("src/lib/subscription-sync.ts");
const documentAccess = load("src/lib/case-document-access.ts");
const purchaseModule = load("src/lib/case-purchase.ts", { "@/lib/case-document-access": documentAccess });
const uid = "11111111-1111-4111-8111-111111111111", cid = "22222222-2222-4222-8222-222222222222";
const aid = "33333333-3333-4333-8333-333333333333";
const real = new Stripe("sk_test_FIXTURE_ONLY");
function env(t) {
  const values = { CASE_PURCHASE_CHECKOUT_ENABLED: "true", CASE_PURCHASE_ACCESS_ENABLED: "true", CASE_PURCHASE_WEBHOOK_ENABLED: "true",
    CASE_PURCHASE_STRIPE_MODE: "test", CASE_PURCHASE_STRIPE_ACCOUNT_ID: "acct_local", STRIPE_CASE_PRICE_ID: "price_local",
    STRIPE_SECRET_KEY: "sk_test_FIXTURE_ONLY", STRIPE_WEBHOOK_SECRET: "whsec_FIXTURE_ONLY", NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3000",
    CASE_PURCHASE_AUTOMATIC_TAX_ENABLED: "false" };
  const before = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]])); Object.assign(process.env, values);
  t.after(() => { for (const [k,v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k]=v; } });
}
function fixture() {
  let observationVersion = 0;
  const time = Math.floor(Date.now()/1000), calls = [], events = [], refunds = [], disputes = [], purchases = [], upserts = [];
  const a = { id: aid, user_id: uid, original_user_id: uid, case_id: cid, original_case_id: cid, livemode: false, status: "creating",
    created_at: new Date(time*1000).toISOString(), stripe_price_id: "price_local", stripe_account_id: "acct_local", checkout_origin: "http://127.0.0.1:3000",
    automatic_tax_enabled: false, pricing_model: "inclusive", checkout_expires_at: new Date((time+3600)*1000).toISOString(), stripe_checkout_session_id: null, stripe_payment_intent_id: null };
  const metadata = { purchase_type: "case_access_v2", case_checkout_attempt_id: aid, user_id: uid, case_id: cid };
  const price = { id: "price_local", active: true, livemode: false, type: "one_time", recurring: null, currency: "usd", unit_amount: 1499, billing_scheme: "per_unit", custom_unit_amount: null, tax_behavior: "inclusive" };
  const s = { id: "cs_local", object: "checkout.session", metadata, mode: "payment", subscription: null, client_reference_id: uid,
    customer: null, livemode: false, currency: "usd", total_details: { amount_discount: 0, amount_tax: 0 },
    automatic_tax: { enabled: false, status: null }, allow_promotion_codes: false, discounts: [], amount_subtotal: 1499,
    amount_total: 1499, payment_status: "unpaid", status: "open", payment_intent: "pi_local", expires_at: time+3600,
    url: "https://checkout.stripe.com/c/pay/synthetic" };
  const pi = { id: "pi_local", object: "payment_intent", metadata: {...metadata}, livemode: false, status: "succeeded", amount: 1499, amount_received: 1499, amount_capturable: 0,
    currency: "usd", customer: null, latest_charge: "ch_local" };
  const charge = { balance_transaction: null, failure_balance_transaction: null, id: "ch_local", paid: true, captured: true, livemode: false, currency: "usd", amount: 1499, payment_intent: "pi_local" };
  const item = { quantity: 1, price, amount_subtotal: 1499, amount_discount: 0 };
  let subscriptionRow = null;
  let claimed = false, createFail = false, bindFail = false, rpcFail = null;
  const parent = { id: cid, slug: "synthetic", case_status: "published", published_at: new Date((time-100)*1000).toISOString(), recording_access_strategy: "members_only" };
  const db = {
    from(table) {
      const filters=[];let update, max;
      const rows=()=> {
        let rows = table === "cases" ? [parent] : table === "case_checkout_attempts" ? (claimed ? [a] : []) : table === "case_purchases" ? purchases : table === "subscriptions" && subscriptionRow ? [subscriptionRow] : [];
        for (const [key,val,kind] of filters) rows=rows.filter(r => kind === "in" ? val.includes(r[key]) : r[key]===val);
        if (update) rows.forEach(r=>Object.assign(r,update));
        return max ? rows.slice(0,max) : rows;
      };
      const q={ select(){return q;},eq(k,v){filters.push([k,v]);return q;},in(k,v){filters.push([k,v,"in"]);return q;},
        order(){return q;},limit(v){max=v;return q;},update(v){update=v;return q;},
        async maybeSingle(){return {data:rows()[0]??null,error:null};},
        upsert(v,opts){upserts.push({table,value:v,opts});subscriptionRow={...v,id:"local",updated_at:"version"};return q;},
        then(resolve,reject){return Promise.resolve({data:rows(),error:null}).then(resolve,reject);},
      };return q;
    },
    async rpc(name,args) {
      calls.push({name,args:structuredClone(args)});
      if (name === "claim_case_refund_observation") return {data:String(++observationVersion),error:null};
      if (rpcFail) { const code=rpcFail;rpcFail=null;return {data:null,error:{code,message:"synthetic retry"}}; }
      if (name === "claim_case_purchase_checkout_priced") { claimed=true;return {data:structuredClone(a),error:null}; }
      if (name === "bind_case_checkout_session") {
        if(bindFail) throw new Error("synthetic persistence interruption");
        a.stripe_checkout_session_id=args.p_facts.session_id;a.stripe_payment_intent_id=args.p_facts.payment_intent_id;if(a.status==="creating")a.status="open";
      }
      if (name === "reconcile_case_checkout_terminal") {
        if (a.status !== "completed") a.status=args.p_facts.session_status === "expired" ? "expired" : "failed";
        return {data:{state:a.status},error:null};
      }
      if (name === "apply_case_payment_event" && args.p_object_status==="paid") a.status="completed";
      if (name === "apply_case_payment_event" && a.status!=="completed" && ["expired","failed_canceled"].includes(args.p_object_status)) a.status="expired";
      return {data:{outcome:"recorded"},error:null};
    },
  };
  const asyncList = list => ({ async *[Symbol.asyncIterator]() {for(const v of list) yield structuredClone(v);} });
  const createCalls=[], keys=new Map();
  const stripe = { webhooks: real.webhooks,
    accounts:{retrieve:async()=>({id:"acct_local"})}, prices:{retrieve:async()=>structuredClone(price)},
    tax:{settings:{retrieve:async()=>({status:"active"})},registrations:{list:async()=>({data:[{id:"taxreg_local"}]})}},
    checkout:{sessions:{
      async create(params,opts) {createCalls.push({params,opts});const serialized=JSON.stringify(params);
        if(keys.has(opts.idempotencyKey)) assert.equal(keys.get(opts.idempotencyKey),serialized);keys.set(opts.idempotencyKey,serialized);
        if(createFail) throw new Error("synthetic timeout after possible create"); return structuredClone(s);},
      retrieve:async()=>structuredClone(s),list:()=>asyncList([s]),listLineItems:async()=>({data:[structuredClone(item)],has_more:false}),
    }},
    paymentIntents:{retrieve:async()=>structuredClone(pi),cancel:async()=>{throw new Error("Unsupported Checkout-owned PI cancellation");}},charges:{retrieve:async()=>structuredClone(charge)},
    refunds:{retrieve:async id=>structuredClone(refunds.find(v=>v.id===id)),list:()=>asyncList(refunds)},
    disputes:{retrieve:async id=>structuredClone(disputes.find(v=>v.id===id)),list:()=>asyncList(disputes)},
    events:{list:()=>asyncList(events)},subscriptions:{retrieve:async()=>{throw new Error("subscription untouched");}},
  };
  const service=purchaseModule.casePurchaseService(stripe,db);
  const event=(type="checkout.session.completed",object=s,id="evt_local")=>({id,object:"event",type,created:time,livemode:false,data:{object:structuredClone(object)}});
  const mocks={"@/lib/stripe":{stripe},"@/lib/supabase/admin":{supabaseAdmin:db},"@/lib/case-purchase":purchaseModule,"@/lib/subscription-sync":subscriptionSync,
    "@/lib/supabase/server":{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:uid}},error:null})}})}};
  return {a,s,pi,charge,parent,item,price,metadata,calls,events,refunds,disputes,purchases,upserts,stripe,service,event,mocks,createCalls,
    setCreateFailure:v=>{createFail=v;},setBindFailure:v=>{bindFail=v;},setRpcFailure:v=>{rpcFail=v;}};
}
const paymentCalls=f=>f.calls.filter(c=>c.name==="apply_case_payment_event");
async function paid(f){await f.service.checkout(uid,cid);f.s.status="complete";f.s.payment_status="paid";}
function post(body={caseId:cid},origin="http://127.0.0.1:3000") {
  return new Request("http://127.0.0.1:3000/api/case-purchases/checkout",{method:"POST",headers:{origin,"Content-Type":"application/json"},body:JSON.stringify(body)});
}
test("checkout uses fixed $14.99 payment parameters and exact server identity",async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);const {params,opts}=f.createCalls[0];
  assert.equal(params.mode,"payment");assert.deepEqual(params.line_items,[{price:"price_local",quantity:1}]);assert.equal(params.client_reference_id,uid);
  assert.deepEqual(params.metadata,f.metadata);assert.deepEqual(params.payment_intent_data.metadata,f.metadata);
  assert.equal(params.allow_promotion_codes,false);assert.equal(params.adaptive_pricing.enabled,false);assert.equal(params.automatic_tax.enabled,false);
  assert.equal(params.subscription_data,undefined);assert.equal(params.customer,undefined);assert.match(opts.idempotencyKey,new RegExp(aid));
});
test("parallel checkout calls converge on one attempt/key and one Stripe Session",async t=>{
  env(t);const f=fixture();const results=await Promise.all(Array.from({length:8},()=>f.service.checkout(uid,cid)));
  assert.equal(new Set(f.createCalls.map(c=>c.opts.idempotencyKey)).size,1);assert.equal(new Set(results.map(r=>r.checkoutUrl)).size,1);
});
test("uncertain creation retries identical parameters and never replaces an old uncertain attempt",async t=>{
  env(t);const f=fixture();f.setCreateFailure(true);await assert.rejects(f.service.checkout(uid,cid));
  f.setCreateFailure(false);await f.service.checkout(uid,cid);assert.equal(f.createCalls[0].opts.idempotencyKey,f.createCalls[1].opts.idempotencyKey);
  const g=fixture();g.a.created_at=new Date(Date.now()-25*3600000).toISOString();
  await g.service.checkout(uid,cid);assert.equal(g.createCalls.length,0);
});
test("persistence failure reconciles the same remotely created Session",async t=>{
  env(t);const f=fixture();f.setBindFailure(true);await assert.rejects(f.service.checkout(uid,cid));f.setBindFailure(false);
  await f.service.checkout(uid,cid);assert.equal(new Set(f.createCalls.map(c=>c.opts.idempotencyKey)).size,1);assert.equal(f.a.stripe_checkout_session_id,"cs_local");
});
for(const [label,mutate] of [
  ["obsolete price",f=>{f.price.unit_amount=199;}],["recurring price",f=>{f.price.type="recurring";}],
  ["wrong currency",f=>{f.price.currency="eur";}],["custom price",f=>{f.price.custom_unit_amount={enabled:true};}],
  ["wrong account",f=>{f.stripe.accounts.retrieve=async()=>({id:"acct_other"});}],
  ["unpublished case",f=>{f.parent.case_status="draft";}],["future case",f=>{f.parent.published_at=new Date(Date.now()+100000).toISOString();}],
  ["feature disabled",()=>{process.env.CASE_PURCHASE_CHECKOUT_ENABLED="false";}],
  ["mode/key mismatch",()=>{process.env.CASE_PURCHASE_STRIPE_MODE="live";}],
]) test(`checkout rejects ${label} without creating a Session`,async t=>{env(t);const f=fixture();mutate(f);await assert.rejects(f.service.checkout(uid,cid));assert.equal(f.createCalls.length,0);});
test("automatic tax requires active settings, registrations and inclusive tax price",async t=>{
  env(t);process.env.CASE_PURCHASE_AUTOMATIC_TAX_ENABLED="true";const f=fixture();f.a.automatic_tax_enabled=true;f.s.automatic_tax.enabled=true;await f.service.checkout(uid,cid);
  assert.equal(f.createCalls[0].params.automatic_tax.enabled,true);
  for(const bad of ["settings","registrations","exclusive"]) {
    const g=fixture();g.a.automatic_tax_enabled=true;
    if(bad==="settings")g.stripe.tax.settings.retrieve=async()=>({status:"pending"});
    if(bad==="registrations")g.stripe.tax.registrations.list=async()=>({data:[]});
    if(bad==="exclusive")g.price.tax_behavior="exclusive";
    await assert.rejects(g.service.checkout(uid,cid));assert.equal(g.createCalls.length,0);
  }
});
for(const [label,mutate] of [
  ["user",f=>{f.s.metadata.user_id="other";}],["case",f=>{f.s.metadata.case_id="other";}],
  ["client reference",f=>{f.s.client_reference_id="other";}],["price",f=>{f.item.price.id="price_other";}],
  ["quantity",f=>{f.item.quantity=2;}],["discount",f=>{f.s.total_details.amount_discount=1;}],
  ["unpaid canonical Session",f=>{f.s.payment_status="unpaid";}],["unsettled intent",f=>{f.pi.status="processing";}],
  ["intent ownership",f=>{f.pi.metadata.user_id="other";}],["received amount",f=>{f.pi.amount_received=199;}],
  ["wrong Charge",f=>{f.charge.payment_intent="pi_other";}],["unpaid Charge",f=>{f.charge.paid=false;}],
])test(`fulfillment rejects inconsistent ${label}`,async t=>{
  env(t);const f=fixture();await paid(f);const event=f.event();mutate(f);await assert.rejects(f.service.processEvent(event));
  assert.equal(paymentCalls(f).length,0);
});
test("verified completed and async-success Events use atomic RPC and preserve Event identity",async t=>{
  env(t);const f=fixture();await paid(f);for(const type of ["checkout.session.completed","checkout.session.async_payment_succeeded"]) {
    const e=f.event(type,f.s,"evt_"+type);assert(await f.service.processEvent(e));assert(await f.service.processEvent(e));
    const args=paymentCalls(f).at(-1).args;assert.equal(args.p_event_id,e.id);assert.equal(args.p_amount_cents,1499);assert.equal(args.p_charge_id,"ch_local");assert.equal(args.p_attempt_id,aid);
  }
});
test("unpaid completion and retryable async failure never fulfill or release",async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="complete";f.pi.status="processing";
  await f.service.processEvent(f.event());assert.equal(paymentCalls(f).at(-1).args.p_object_status,"unpaid");
  f.pi.status="requires_payment_method";f.pi.amount_received=0;await f.service.processEvent(f.event("checkout.session.async_payment_failed"));
  assert.equal(paymentCalls(f).at(-1).args.p_object_status,"failed");assert.equal(f.a.status,"open");
  f.events.push(f.event("checkout.session.async_payment_failed"));const before=f.createCalls.length;await f.service.checkout(uid,cid);assert.equal(f.createCalls.length,before);
});
test("expired Session without PaymentIntent still records transactional receipt",async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="expired";f.s.payment_intent=null;f.a.stripe_payment_intent_id=null;
  await f.service.processEvent(f.event("checkout.session.expired"));const args=paymentCalls(f).at(-1).args;
  assert.equal(args.p_object_status,"expired");assert.equal(args.p_payment_intent_id,"unassigned:cs_local");assert.equal(f.a.status,"expired");
});
for(const [name,type,status,amount] of [["partial refund","refund.updated","succeeded",1],["full refund","refund.created","succeeded",1499],
  ["pending refund","refund.updated","pending",1499],["formal dispute","charge.dispute.created","needs_response",1499],["won dispute","charge.dispute.closed","won",1499]]) {
  test(`${name} is independently retrieved and sent to restricted transactional RPC`,async t=>{
    env(t);const f=fixture();await paid(f);const obj={id:type.startsWith("refund")?"re_local":"dp_local",object:type.startsWith("refund")?"refund":"dispute",status,amount,
      currency:"usd",payment_intent:"pi_local",charge:"ch_local",created:Math.floor(Date.now()/1000)};
    (obj.object==="refund"?f.refunds:f.disputes).push(obj);await f.service.processEvent(f.event(type,obj));
    const args=paymentCalls(f).at(-1).args;assert.equal(args.p_object_id,obj.id);assert.equal(args.p_object_status,status);assert.equal(args.p_amount_cents,amount);
  });
}
test("canonical refunds and disputes reconcile before late payment fulfillment",async t=>{
  env(t);const f=fixture();await paid(f);for(const [id,object,status]of [["re_late","refund","succeeded"],["dp_late","dispute","under_review"]]) {
    const obj={id,object,status,amount:1499,currency:"usd",payment_intent:"pi_local",charge:"ch_local",created:Math.floor(Date.now()/1000)};
    (object==="refund"?f.refunds:f.disputes).push(obj);
  }
  await f.service.processEvent(f.event());const observations=f.calls.filter(c=>c.name==="apply_case_purchase_observation");
  assert.equal(observations[0].args.p_object_id,"re_late");assert.equal(observations[1].args.p_object_id,"dp_late");
  assert(observations.every(c=>!("p_event_id" in c.args)));assert.equal(paymentCalls(f).length,1);assert.equal(paymentCalls(f)[0].args.p_object_status,"paid");
  assert(f.calls.indexOf(observations[1])<f.calls.indexOf(paymentCalls(f)[0]));
});
test("recovery requires authenticated ownership and retrieved genuine Event, never a return URL",async t=>{
  env(t);const f=fixture();await paid(f);let result=await f.service.recoverForUser(uid,cid);assert.equal(result.state,"pending");assert.equal(paymentCalls(f).length,0);
  await assert.rejects(f.service.recoverForUser("other",cid));f.events.push(f.event());await f.service.recoverForUser(uid,cid);assert.equal(paymentCalls(f).length,1);
});
test("RPC serialization/deadlock failure retries identical facts",async t=>{
  env(t);for(const code of ["40001","40P01"]) {const f=fixture();f.setRpcFailure(code);await f.service.checkout(uid,cid);const claims=f.calls.filter(c=>c.name==="claim_case_purchase_checkout_priced");assert.equal(claims.length,2);assert.deepEqual(claims[0].args,claims[1].args);}
});
test("HTTP rejects anonymous callers, cross-site POSTs and browser financial/identity fields",async t=>{
  env(t);const f=fixture();const h=load("src/lib/case-purchase-http.ts",f.mocks);
  for(const req of [post({caseId:cid,user_id:uid}),post({caseId:cid,price:199}),post({caseId:cid},"https://evil.invalid")]) {
    const response=await h.purchaseRequest(req,"checkout");assert([400,403].includes(response.status));assert.equal(response.headers.get("cache-control"),"private, no-store");
  }
  f.mocks["@/lib/supabase/server"].createClient=async()=>({auth:{getUser:async()=>({data:{user:null},error:null})}});
  assert.equal((await h.purchaseRequest(post(),"checkout")).status,401);assert.equal(f.createCalls.length,0);
});
test("webhook requires genuine raw-body HMAC before processing and rejects tampering",async t=>{
  env(t);const f=fixture();await paid(f);const route=load("src/app/api/stripe/webhook/route.ts",f.mocks);
  const payload=JSON.stringify(f.event());const signature=real.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
  const request=body=>new Request("http://local.invalid/api/stripe/webhook",{method:"POST",headers:{"stripe-signature":signature},body});
  const old=console.error;console.error=()=>{};t.after(()=>{console.error=old;});
  assert.equal((await route.POST(request(payload+" "))).status,400);assert.equal(paymentCalls(f).length,0);
  assert.equal((await route.POST(request(payload))).status,200);assert.equal(paymentCalls(f).length,1);
});
for(const [label,change]of[["wrong event mode",e=>{e.livemode=true;}],["connected account",e=>{e.account="acct_other";}]]) {
  test(`signed purchase rejects ${label}`,async t=>{env(t);const f=fixture();await paid(f);const e=f.event();change(e);await assert.rejects(f.service.processEvent(e));assert.equal(paymentCalls(f).length,0);});
}
test("every subscription lifecycle event reaches membership synchronization without a case payment",async t=>{
  env(t);const f=fixture();const sub={id:"sub_local",metadata:{user_id:uid},status:"active",customer:"cus_local",livemode:false,cancel_at_period_end:false,
    items:{data:[{current_period_start:100,current_period_end:200,price:{id:"price_subscription"}}]}};
  f.stripe.subscriptions.retrieve=async()=>sub;
  const route=load("src/app/api/stripe/webhook/route.ts",f.mocks);
  for(const type of ["customer.subscription.created","customer.subscription.updated","customer.subscription.deleted","customer.subscription.paused","customer.subscription.resumed"]) {
    const payload=JSON.stringify(f.event(type,sub,"evt_sub"));const sig=real.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
    assert.equal((await route.POST(new Request("http://local.invalid",{method:"POST",headers:{"stripe-signature":sig},body:payload}))).status,200);
  }
  assert.equal(f.upserts.length,1);assert.equal(f.upserts[0].opts.onConflict,"user_id");assert.equal(f.upserts[0].value.current_period_end,new Date(200000).toISOString());
  assert.equal(paymentCalls(f).length,0);assert.equal(f.createCalls.length,0);
});
test("one-time purchase UI distinguishes monthly membership and never trusts success redirect",()=>{
  const Controls=load("src/app/case-purchases/purchase-controls.tsx",{"next/link":{__esModule:true,default:({children,...props})=>React.createElement("a",props,children)}}).default;
  const html=renderToStaticMarkup(React.createElement(Controls,{caseId:cid,signedIn:true,success:true}));
  assert.match(html,/Unlock this case for \$14\.99/);assert.match(html,/One payment. No recurring charges/);assert.match(html.replace(/<[^>]*>/g,""),/\$2\.99\/month/);assert.match(html,/does not confirm payment/);assert.doesNotMatch(html,/session_id|pi_local|object_key/);
});
test("a delayed failure after successful payment is historical and never cancels the paid intent",async t=>{
  env(t);const f=fixture();await paid(f);const old=f.event("checkout.session.async_payment_failed");old.data.object.payment_status="unpaid";
  let canceled=false;f.stripe.paymentIntents.cancel=async()=>{canceled=true;throw new Error("must not cancel paid intent");};
  await f.service.processEvent(old);assert.equal(canceled,false);assert.equal(paymentCalls(f).at(-1).args.p_object_status,"failed");
});
test("unpaid Session with inconsistent received funds fails closed",async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="complete";f.pi.status="requires_payment_method";
  f.stripe.paymentIntents.cancel=async()=>{throw new Error("uncertain cancellation");};
  await assert.rejects(f.service.processEvent(f.event("checkout.session.async_payment_failed")));assert.equal(paymentCalls(f).length,0);assert.equal(f.a.status,"open");
});
test("recovery can resume only the authenticated user's existing verified Checkout Session",async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);const before=f.createCalls.length;
  const result=await f.service.recoverForUser(uid,cid);assert.equal(result.checkoutUrl,f.s.url);assert.equal(f.createCalls.length,before);
  await assert.rejects(f.service.recoverForUser("99999999-9999-4999-8999-999999999999",cid));
});
test("subscription Checkout completion and expiration use the existing subscription branch",async t=>{
  env(t);const f=fixture();const sub={id:"sub_existing",metadata:{user_id:uid},status:"trialing",customer:"cus_existing",livemode:false,cancel_at_period_end:false,
    items:{data:[{current_period_start:100,current_period_end:200,price:{id:"price_membership"}}]}};
  f.stripe.subscriptions.retrieve=async()=>sub;const route=load("src/app/api/stripe/webhook/route.ts",f.mocks);
  for(const type of ["checkout.session.completed","checkout.session.expired"]) {
    const object={id:"cs_membership",mode:"subscription",subscription:sub.id,customer:sub.customer,livemode:false,client_reference_id:uid,metadata:{user_id:uid},status:type.endsWith("expired")?"expired":"complete"};
    const payload=JSON.stringify(f.event(type,object));const sig=real.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
    assert.equal((await route.POST(new Request("http://local.invalid",{method:"POST",headers:{"stripe-signature":sig},body:payload}))).status,200);
  }
  assert.equal(f.upserts.length,1);assert.equal(f.upserts[0].value.status,"trialing");assert.equal(paymentCalls(f).length,0);
});
test("purchase webhook failures are generic and retryable; disabled processing never silently fulfills",async t=>{
  env(t);const f=fixture();await paid(f);process.env.CASE_PURCHASE_WEBHOOK_ENABLED="false";
  const route=load("src/app/api/stripe/webhook/route.ts",f.mocks);const payload=JSON.stringify(f.event());
  const sig=real.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
  const response=await route.POST(new Request("http://local.invalid",{method:"POST",headers:{"stripe-signature":sig},body:payload}));
  assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/pi_local|cs_local|user_id|SECRET/);assert.equal(paymentCalls(f).length,0);
});
test("status is private, exact-user and exact-case and exposes no payment identifiers",async t=>{
  env(t);const f=fixture();f.purchases.push({user_id:uid,case_id:cid,livemode:false,amount_paid_cents:1499,tax_amount_cents:0,pricing_model:"exclusive",currency:"usd",paid_at:new Date(Date.now()-1000).toISOString(),refunded_at:null,revoked_at:null,refund_review_required:false,stripe_payment_intent_id:"PRIVATE_PI"});
  const http=load("src/lib/case-purchase-http.ts",f.mocks);
  const response=await http.purchaseRequest(new Request(`http://127.0.0.1:3000/api/case-purchases/status?caseId=${cid}`),"status");
  assert.equal(response.status,200);assert.equal(response.headers.get("cache-control"),"private, no-store");assert.deepEqual(await response.json(),{state:"owned",reviewRequired:false});
  assert.notEqual((await f.service.status("other",cid)).state,"owned");
});
test("open Automatic Tax Session may wait for an address without claiming paid totals",async t=>{
  env(t);process.env.CASE_PURCHASE_AUTOMATIC_TAX_ENABLED="true";const f=fixture();f.a.automatic_tax_enabled=true;f.s.automatic_tax={enabled:true,status:"requires_location"};
  f.s.amount_subtotal=null;f.s.amount_total=null;f.s.total_details=null;
  const result=await f.service.checkout(uid,cid);assert.equal(result.state,"checkout_open");assert.equal(paymentCalls(f).length,0);
  f.s.status="complete";f.s.payment_status="paid";
  await assert.rejects(f.service.processEvent(f.event()));assert.equal(paymentCalls(f).length,0);
});
test("paid Automatic Tax Session requires final complete tax calculation and matching gross",async t=>{
  env(t);process.env.CASE_PURCHASE_AUTOMATIC_TAX_ENABLED="true";const f=fixture();f.a.automatic_tax_enabled=true;f.s.automatic_tax={enabled:true,status:"complete"};
  await paid(f);f.s.total_details.amount_tax=120;f.s.amount_total=1499;f.pi.amount=1499;f.pi.amount_received=1499;f.charge.amount=1499;
  await f.service.processEvent(f.event());assert.equal(paymentCalls(f).at(-1).args.p_amount_cents,1499);
  f.s.automatic_tax.status="requires_location";await assert.rejects(f.service.processEvent(f.event("checkout.session.async_payment_succeeded")));
});
test("Session expiry cannot release a processing PaymentIntent for a second charge",async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="expired";f.pi.status="processing";
  await assert.rejects(f.service.processEvent(f.event("checkout.session.expired")));assert.equal(paymentCalls(f).length,0);assert.equal(f.a.status,"open");
  f.pi.status="requires_payment_method";f.pi.amount_received=0;f.pi.latest_charge=null;await f.service.processEvent(f.event("checkout.session.expired"));
  assert.equal(f.pi.status,"requires_payment_method");assert.equal(paymentCalls(f).at(-1).args.p_object_status,"expired");assert.equal(f.a.status,"expired");
});
test("configured but paused purchase webhook never silently acknowledges a known refund",async t=>{
  env(t);const f=fixture();await paid(f);process.env.CASE_PURCHASE_WEBHOOK_ENABLED="false";
  const refund={id:"re_paused",object:"refund",status:"succeeded",amount:1499,currency:"usd",payment_intent:"pi_local",charge:"ch_local",created:Math.floor(Date.now()/1000)};
  f.refunds.push(refund);await assert.rejects(f.service.processEvent(f.event("refund.updated",refund)));assert.equal(paymentCalls(f).length,0);
});

for (const canonicalStatus of ["failed", "canceled", "pending", "requires_action", "succeeded"]) {
  test(`refund.failed reconciles canonical ${canonicalStatus} without rewriting signed facts`, async t => {
    env(t);const f=fixture();await paid(f);
    const refund={id:"re_lifecycle",object:"refund",status:canonicalStatus,amount:1499,currency:"usd",payment_intent:"pi_local",charge:"ch_local",created:Math.floor(Date.now()/1000)};
    f.refunds.push(refund);const event=f.event("refund.failed",{...refund,status:"failed"});
    assert.equal(await f.service.processEvent(event),true);
    const facts=paymentCalls(f).at(-1).args;
    assert.equal(facts.p_event_id,event.id);assert.equal(facts.p_event_type,"refund.failed");assert.equal(facts.p_object_status,"failed");
    assert.equal(facts.p_refund_snapshot.status,canonicalStatus);assert.match(facts.p_refund_snapshot.version,/^[1-9][0-9]*$/);
    assert(f.calls.findIndex(c=>c.name==="claim_case_refund_observation")<f.calls.findIndex(c=>c.name==="apply_case_payment_event"));
  });
}
test("stale succeeded event carries canonical failure and replay obtains a new observation",async t=>{
 env(t);const f=fixture();await paid(f);const refund={id:"re_stale",object:"refund",status:"failed",amount:1499,currency:"usd",payment_intent:"pi_local",charge:"ch_local",created:Math.floor(Date.now()/1000)};
 f.refunds.push(refund);const event=f.event("refund.updated",{...refund,status:"succeeded"});
 await f.service.processEvent(event);await f.service.processEvent(event);
 const calls=paymentCalls(f);assert.equal(calls.length,2);assert.equal(calls[0].args.p_object_status,"succeeded");assert.equal(calls[0].args.p_refund_snapshot.status,"failed");
 assert.notEqual(calls[0].args.p_refund_snapshot.version,calls[1].args.p_refund_snapshot.version);assert.equal(calls[0].args.p_event_id,calls[1].args.p_event_id);
});
test("failed canonical retrieval never sends historical refund success to the ledger",async t=>{
 env(t);const f=fixture();await paid(f);const refund={id:"re_unavailable",object:"refund",status:"succeeded",amount:1499,currency:"usd",payment_intent:"pi_local",charge:"ch_local",created:Math.floor(Date.now()/1000)};
 f.stripe.refunds.retrieve=async()=>{throw new Error("synthetic unavailable");};
 await assert.rejects(f.service.processEvent(f.event("refund.updated",refund)));assert.equal(paymentCalls(f).length,0);
});
test("signed refund.failed is retryable while purchase webhook processing is paused",async t=>{
 env(t);const f=fixture();await paid(f);process.env.CASE_PURCHASE_WEBHOOK_ENABLED="false";
 const refund={id:"re_paused_failure",object:"refund",status:"failed",amount:1499,currency:"usd",payment_intent:"pi_local",charge:"ch_local",created:Math.floor(Date.now()/1000)};f.refunds.push(refund);
 const payload=JSON.stringify(f.event("refund.failed",refund));const signature=real.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
 const route=load("src/app/api/stripe/webhook/route.ts",f.mocks);const response=await route.POST(new Request("http://local.invalid",{method:"POST",headers:{"stripe-signature":signature},body:payload}));
 assert.equal(response.status,503);assert.equal(paymentCalls(f).length,0);
});

test("failed full refund awaiting audited restoration is suspended rather than falsely reported refunded",async t=>{
 env(t);const f=fixture();f.purchases.push({user_id:uid,case_id:cid,livemode:false,amount_paid_cents:1499,tax_amount_cents:0,pricing_model:"exclusive",currency:"usd",paid_at:new Date(Date.now()-1000).toISOString(),refunded_at:new Date().toISOString(),revoked_at:new Date().toISOString(),refunded_amount_cents:0,refund_review_required:false});
 assert.equal((await f.service.status(uid,cid)).state,"suspended");f.purchases[0].refunded_amount_cents=1499;assert.equal((await f.service.status(uid,cid)).state,"refunded");
});

const terminalCalls=f=>f.calls.filter(c=>c.name==="reconcile_case_checkout_terminal");
function unpaidIntent(f,status="requires_payment_method") {f.pi.status=status;f.pi.amount_received=0;f.pi.latest_charge=null;}
for(const hasIntent of [false,true])test(`expired/unpaid recovery without Events releases lock; PI=${hasIntent}`,async t=>{
 env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="expired";unpaidIntent(f);
 if(!hasIntent){f.s.payment_intent=null;f.a.stripe_payment_intent_id=null;}
 f.stripe.events.list=()=>{throw new Error("Expiry recovery must not depend on Events");};
 for(let n=0;n<2;n++)assert.equal((await f.service.recoverForUser(uid,cid)).state,"expired");
 assert.equal(f.a.status,"expired");assert.equal(f.createCalls.length,1);assert.equal(paymentCalls(f).length,0);assert.equal(terminalCalls(f).length,2);
});
test("expired duplicate signed Events record genuine identity and never cancel",async t=>{
 env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="expired";unpaidIntent(f);
 const e=f.event("checkout.session.expired");await f.service.processEvent(e);await f.service.processEvent(e);
 assert.equal(f.a.status,"expired");assert(paymentCalls(f).every(c=>c.args.p_event_id===e.id));assert.equal(f.createCalls.length,1);
});
test("complete/unpaid already canceled PI safely releases as failed without Events",async t=>{
 env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="complete";unpaidIntent(f,"canceled");
 assert.equal((await f.service.recoverForUser(uid,cid)).state,"failed");assert.equal(f.a.status,"failed");assert.equal(paymentCalls(f).length,0);
 await f.service.processEvent(f.event("checkout.session.async_payment_failed"));assert.equal(f.a.status,"failed");
 assert.equal(paymentCalls(f).at(-1).args.p_object_status,"failed");
});
for(const status of ["requires_payment_method","processing","requires_action","requires_confirmation"])test(`complete/unpaid ${status} is held, not canceled`,async t=>{
 env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="complete";unpaidIntent(f,status);
 for(let n=0;n<2;n++)assert.deepEqual(await f.service.recoverForUser(uid,cid),{state:"pending",reason:"unpaid_intent_not_terminal"});
 assert.equal(f.a.status,"open");assert.equal(terminalCalls(f).length,0);assert.equal(f.createCalls.length,1);
});
for(const change of [f=>{f.pi.amount_received=1;},f=>{f.pi.status="processing";},f=>{f.s.payment_status="paid";},f=>{f.pi.latest_charge="ch_local";}])test("inconsistent terminal facts do not release or fulfill",async t=>{
 env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="expired";unpaidIntent(f);change(f);
 await assert.rejects(f.service.recoverForUser(uid,cid));assert.equal(terminalCalls(f).length,0);assert.equal(paymentCalls(f).length,0);assert.equal(f.a.status,"open");
});
test("failed charge fact permits expired unpaid release without cancellation",async t=>{
 env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="expired";unpaidIntent(f);f.pi.latest_charge=f.charge.id;
 Object.assign(f.charge,{status:"failed",paid:false,captured:false});assert.equal((await f.service.recoverForUser(uid,cid)).state,"expired");
});
test("late verified payment after terminal reconciliation still fulfills once through original Event",async t=>{
 env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="complete";unpaidIntent(f,"canceled");await f.service.recoverForUser(uid,cid);
 f.s.payment_status="paid";f.pi.status="succeeded";f.pi.amount_received=1499;f.pi.latest_charge=f.charge.id;
 const e=f.event("checkout.session.async_payment_succeeded");await f.service.processEvent(e);await f.service.processEvent(e);
 assert.equal(f.a.status,"completed");assert(paymentCalls(f).every(c=>c.args.p_event_id===e.id));
});
test("paid canonical Session without recoverable Event stays pending and never fabricates fulfillment",async t=>{
 env(t);const f=fixture();await paid(f);assert.deepEqual(await f.service.recoverForUser(uid,cid),{state:"pending",reason:"paid_awaiting_verified_event"});
 assert.equal(paymentCalls(f).length,0);assert.equal(terminalCalls(f).length,0);assert.equal(f.createCalls.length,1);
});
test("concurrent terminal recoveries never create a replacement or fabricate Events",async t=>{
 env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="expired";unpaidIntent(f);
 const results=await Promise.all([f.service.recoverForUser(uid,cid),f.service.recoverForUser(uid,cid)]);
 assert(results.every(r=>r.state==="expired"));assert.equal(f.createCalls.length,1);assert.equal(paymentCalls(f).length,0);
});
for(const search of ["events","sessions"])test(`bounded ${search} search fails explicitly without another Session`,async t=>{
 env(t);const f=fixture();await paid(f);
 const values=Array.from({length:1001},(_,n)=>({id:"unrelated_"+n,data:{object:{id:"unrelated"}},metadata:{}}));
 const list=()=>({async *[Symbol.asyncIterator](){yield* values;}});
 if(search==="events")f.stripe.events.list=list;else{f.a.stripe_checkout_session_id=null;f.stripe.checkout.sessions.list=list;}
 await assert.rejects(f.service.recoverForUser(uid,cid),/search limit reached/);assert.equal(f.createCalls.length,1);assert.equal(paymentCalls(f).length,0);assert.equal(terminalCalls(f).length,0);
});

test("purchase Event evidence projection excludes secrets and unnecessary customer fields",async t=>{
 env(t);const f=fixture();await paid(f);const e=f.event();Object.assign(e.data.object,{customer_email:"private@example.invalid",client_secret:"NEVER_STORE_SECRET",url:"https://checkout.stripe.com/private"});e.data.object.metadata.unrelated="PRIVATE_METADATA";
 await f.service.processEvent(e);const archived=f.calls.find(c=>c.name==="archive_case_purchase_event").args.p_evidence;
 assert(!/private@example|NEVER_STORE|PRIVATE_METADATA|checkout.stripe/.test(JSON.stringify(archived)));
 assert.equal(archived.id,e.id);assert.deepEqual(archived.data.object.metadata,f.metadata);
 assert(f.calls.findIndex(c=>c.name==="archive_case_purchase_event")<f.calls.findIndex(c=>c.name==="apply_case_payment_event"));
});
test("archive persistence failure returns retryable webhook response without fulfillment",async t=>{
 env(t);const f=fixture();await paid(f);f.setRpcFailure("42501");const route=load("src/app/api/stripe/webhook/route.ts",f.mocks);
 const payload=JSON.stringify(f.event());const signature=real.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
 const r=await route.POST(new Request("http://local.invalid/api/stripe/webhook",{method:"POST",headers:{"stripe-signature":signature},body:payload}));
 assert.equal(r.status,503);assert.equal(paymentCalls(f).length,0);
});
function page(values,more=false){return Object.assign(Promise.resolve({data:structuredClone(values),has_more:more}),{async *[Symbol.asyncIterator](){for(const v of values)yield structuredClone(v);}});}
async function operatorFixture(){const f=fixture();await paid(f);f.charge.status="succeeded";f.charge.amount_refunded=0;f.charge.disputed=false;f.stripe.refunds.list=()=>page([]);f.stripe.disputes.list=()=>page([]);return f;}
test("operator refresh pages canonical reversals and never grants from paid status alone",async t=>{
 env(t);const f=await operatorFixture();let cursor={};const seen=[];
 for(let n=0;n<4;n++){const r=await f.service.operatorStep(aid,cursor,"refresh",{id:uid,lease:cid});seen.push(r.outcome);cursor=r.cursor;if(r.outcome==="done")break;}
 assert.deepEqual(seen,["continue","continue","done"]);assert.equal(cursor.complete,true);assert.equal(paymentCalls(f).length,0);assert.equal(f.createCalls.length,1);
 assert(f.calls.filter(c=>c.name==="apply_case_purchase_observation").every(c=>c.args.p_operation_id===uid && c.args.p_lease===cid));
});
test("operator pagination preserves exact cursor and incomplete result",async t=>{
 env(t);const f=await operatorFixture();const refund={id:"re_cursor",object:"refund",status:"succeeded",amount:500,currency:"usd",payment_intent:"pi_local",charge:"ch_local",created:1};f.refunds.push(refund);
 let params;f.stripe.refunds.list=p=>{params=p;return page([refund],true);};
 const r=await f.service.operatorStep(aid,{phase:"refunds",after:"re_before"},"refresh",{id:uid,lease:cid});
 assert.equal(params.starting_after,"re_before");assert.deepEqual(r.cursor,{phase:"refunds",after:"re_cursor"});assert.equal(r.outcome,"continue");assert.equal(paymentCalls(f).length,0);
});
test("operator missing paid Event remains review rather than synthetic fulfillment",async t=>{
 env(t);const f=await operatorFixture();f.stripe.events.list=()=>page([]);
 const r=await f.service.operatorStep(aid,{phase:"remote_events"},"reconcile",{id:uid,lease:cid});
 assert.equal(r.error,"verified_payment_event_missing");assert.equal(paymentCalls(f).length,0);assert.equal(f.createCalls.length,1);
});
test("operator canonical terminal recovery needs no Event or new Checkout",async t=>{
 env(t);const f=fixture();await f.service.checkout(uid,cid);f.s.status="expired";unpaidIntent(f);f.stripe.events.list=()=>{throw new Error("Event unavailable");};
 assert.equal((await f.service.operatorStep(aid,{},"reconcile",{id:uid,lease:cid})).outcome,"done");assert.equal(f.a.status,"expired");assert.equal(paymentCalls(f).length,0);assert.equal(f.createCalls.length,1);
});
test("operator current adverse linked payment facts reapply a hold before review",async t=>{
 env(t);const f=await operatorFixture();f.pi.status="canceled";f.pi.amount_received=0;f.charge.paid=false;f.charge.captured=false;f.charge.status="failed";
 const r=await f.service.operatorStep(aid,{},"refresh",{id:uid,lease:cid});assert.equal(r.outcome,"review");assert.equal(r.error,"adverse_payment_facts");
 const fact=f.calls.find(c=>c.name==="apply_case_purchase_observation");assert.equal(fact.args.p_facts.intent_status,"canceled");assert.equal(fact.args.p_facts.paid,false);assert.equal(paymentCalls(f).length,0);
});

// Minimum-launch durability: genuine signatures are simulated locally with the
// Stripe SDK. No remote Stripe calls, payment or database writes occur here.
async function deliverSigned(f, event) {
  const route=load("src/app/api/stripe/webhook/route.ts",f.mocks);
  const payload=JSON.stringify(event);
  const signature=real.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
  return route.POST(new Request("http://local.invalid/api/stripe/webhook",{method:"POST",headers:{"stripe-signature":signature},body:payload}));
}
function reversalEvent(f, object="refund") {
  const value={id:object==="refund"?"re_launch":"dp_launch",object,status:object==="refund"?"succeeded":"needs_response",amount:1499,currency:"usd",payment_intent:f.pi.id,charge:f.charge.id,created:Math.floor(Date.now()/1000)};
  (object==="refund"?f.refunds:f.disputes).push(value);
  return f.event(object==="refund"?"refund.updated":"charge.dispute.created",value);
}
for (const kind of ["session","refund","dispute"]) test(`durability: ${kind} is archived before an account outage and retries safely`,async t=>{
  env(t);const f=fixture();await paid(f);const event=kind==="session"?f.event():reversalEvent(f,kind);
  const original=f.stripe.accounts.retrieve;
  f.stripe.accounts.retrieve=async()=>{assert(f.calls.some(c=>c.name==="archive_case_purchase_event"));throw new Error("synthetic account outage");};
  assert.equal((await deliverSigned(f,event)).status,503);
  assert.equal(paymentCalls(f).length,0);assert.equal(f.calls.filter(c=>c.name==="apply_case_purchase_observation").length,0);
  assert.equal(f.calls.find(c=>c.name==="archive_case_purchase_event").args.p_evidence.id,event.id);
  f.stripe.accounts.retrieve=original;
  assert.equal((await deliverSigned(f,event)).status,200);
  const archive=f.calls.filter(c=>c.name==="archive_case_purchase_event");assert.equal(archive.length,2);assert.deepEqual(archive[0].args,archive[1].args);
  assert.equal(f.createCalls.length,1); // Only the original fixture checkout.
});
for (const kind of ["session","refund","dispute"]) test(`durability: ${kind} archive failure makes zero Stripe reads and returns503`,async t=>{
  env(t);const f=fixture();await paid(f);const event=kind==="session"?f.event():reversalEvent(f,kind);let reads=0;
  f.stripe.accounts.retrieve=async()=>{reads++;throw new Error("must not reach Stripe");};
  f.stripe.paymentIntents.retrieve=async()=>{reads++;throw new Error("must not reach PI");};
  f.setRpcFailure("42501");assert.equal((await deliverSigned(f,event)).status,503);assert.equal(reads,0);assert.equal(paymentCalls(f).length,0);
});
for (const step of ["session","payment_intent","refund","dispute"]) test(`durability: ${step} verification outage retains evidence without acknowledgment`,async t=>{
  env(t);const f=fixture();await paid(f);const event=["refund","dispute"].includes(step)?reversalEvent(f,step):f.event();
  const fail=async()=>{assert(f.calls.some(c=>c.name==="archive_case_purchase_event"));throw new Error("synthetic verification outage");};
  if(step==="session")f.stripe.checkout.sessions.retrieve=fail;
  if(step==="payment_intent")f.stripe.paymentIntents.retrieve=fail;
  if(step==="refund")f.stripe.refunds.retrieve=fail;
  if(step==="dispute")f.stripe.disputes.retrieve=fail;
  assert.equal((await deliverSigned(f,event)).status,503);assert.equal(paymentCalls(f).length,0);
});
for (const change of [e=>{e.livemode=true;},e=>{e.account="acct_other";},e=>{e.data.object.metadata.user_id=cid;},e=>{e.data.object.id="cs_wrong";}]) test("durability: invalid local binding is rejected before archive or Stripe read",async t=>{
  env(t);const f=fixture();await paid(f);const event=f.event();change(event);let reads=0;f.stripe.accounts.retrieve=async()=>{reads++;throw new Error("unexpected read");};
  assert.equal((await deliverSigned(f,event)).status,503);assert.equal(reads,0);assert(!f.calls.some(c=>c.name==="archive_case_purchase_event"));
});
test("durability: unowned subscription reversal is not archived or processed as a case",async t=>{
  env(t);const f=fixture();await paid(f);const event=reversalEvent(f);event.data.object.payment_intent="pi_subscription";
  f.stripe.paymentIntents.retrieve=async()=>({id:"pi_subscription",metadata:{user_id:uid}});
  assert.equal((await deliverSigned(f,event)).status,200);assert(!f.calls.some(c=>c.name==="archive_case_purchase_event"));assert.equal(paymentCalls(f).length,0);
});

function taxed(f, model, tax) {
  f.a.pricing_model=model; f.a.automatic_tax_enabled=true;f.price.tax_behavior=model;
  f.s.automatic_tax={enabled:true,status:"complete"};f.s.total_details.amount_tax=tax;
  f.s.amount_total=model==="inclusive"?1499:1499+tax;
  f.pi.amount=f.pi.amount_received=f.charge.amount=f.s.amount_total;
}
for (const [model,tax] of [["inclusive",0],["inclusive",120],["inclusive",1499],["exclusive",0],["exclusive",120]]) {
  test(`pricing ${model}/${tax}: fulfillment and recovery preserve authoritative gross`,async t=>{
    env(t);process.env.CASE_PURCHASE_AUTOMATIC_TAX_ENABLED="true";const f=fixture();
    // Claim a bound historical attempt before changing current Price settings.
    await f.service.checkout(uid,cid);taxed(f,model,tax);f.s.status="complete";f.s.payment_status="paid";
    await f.service.processEvent(f.event());const payment=paymentCalls(f).at(-1).args;
    assert.equal(payment.p_amount_cents,model==="inclusive"?1499:1499+tax);
    const bound=f.calls.filter(x=>x.name==="bind_case_checkout_session").at(-1).args.p_facts;
    assert.equal(bound.tax_total,tax);assert.equal(bound.amount_total,f.pi.amount_received);
    f.events.push(f.event());await f.service.recoverForUser(uid,cid);
    assert.equal(f.createCalls.length,1);assert.equal(paymentCalls(f).at(-1).args.p_amount_cents,f.s.amount_total);
  });
}
for(const [name,mutate] of [
  ["tax added above inclusive total",f=>{f.s.amount_total=f.pi.amount=f.pi.amount_received=f.charge.amount=1619;}],
  ["tax exceeds total",f=>{f.s.total_details.amount_tax=1500;}],
  ["fractional tax",f=>{f.s.total_details.amount_tax=1.5;}],
  ["unknown pricing classification",f=>{f.a.pricing_model="unknown";}],
  ["underpaid intent",f=>{f.pi.amount_received=1498;}],
  ["incomplete tax",f=>{f.s.automatic_tax.status="requires_location";}],
  ["unpaid complete Session",f=>{f.s.payment_status="unpaid";}],
]) test(`inclusive payment rejects ${name}`,async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);taxed(f,"inclusive",120);f.s.status="complete";f.s.payment_status="paid";mutate(f);
  try {await f.service.processEvent(f.event());}catch{}
  assert.equal(paymentCalls(f).filter(x=>x.args.p_object_status==="paid").length,0);
});
test("included tax does not alter refund amount or duplicate event identity",async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);taxed(f,"inclusive",120);f.s.status="complete";f.s.payment_status="paid";
  await f.service.processEvent(f.event());const r={id:"re_inclusive",object:"refund",status:"succeeded",amount:1499,currency:"usd",payment_intent:f.pi.id,charge:f.charge.id,created:Math.floor(Date.now()/1000)};f.refunds.push(r);
  const event=f.event("refund.created",r,"evt_inclusive_refund");await f.service.processEvent(event);await f.service.processEvent(event);
  const facts=paymentCalls(f).filter(x=>x.args.p_object_id===r.id);assert.ok(facts.length);assert.ok(facts.every(x=>x.args.p_amount_cents===1499));
});
for(const model of ["inclusive","exclusive"])test(`status honors persisted ${model} independently of current tax flag`,async t=>{
  env(t);const f=fixture();f.purchases.push({user_id:uid,case_id:cid,livemode:false,pricing_model:model,amount_paid_cents:model==="inclusive"?1499:1619,tax_amount_cents:120,currency:"usd",paid_at:new Date(Date.now()-1000).toISOString(),refunded_at:null,revoked_at:null,refund_review_required:false});
  assert.equal((await f.service.status(uid,cid)).state,"owned");
  f.purchases[0].amount_paid_cents=1498;await assert.rejects(f.service.status(uid,cid));
});

test("inclusive paid fulfillment remains available when new checkout is OFF",async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);taxed(f,"inclusive",120);f.s.status="complete";f.s.payment_status="paid";
  process.env.CASE_PURCHASE_CHECKOUT_ENABLED="false";await f.service.processEvent(f.event());assert.equal(paymentCalls(f).at(-1).args.p_amount_cents,1499);
  assert.equal(f.createCalls.length,1);
});
test("new checkout persists inclusive model and rejects a historical exclusive Price before creating",async t=>{
  env(t);const f=fixture();await f.service.checkout(uid,cid);
  assert.equal(f.calls.find(x=>x.name==="claim_case_purchase_checkout_priced").args.p_pricing_model,"inclusive");
  const g=fixture();g.price.tax_behavior="exclusive";await assert.rejects(g.service.checkout(uid,cid));assert.equal(g.createCalls.length,0);
});
