import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest, NextResponse } from "next/server.js";
import { checkout, continuation, load } from "./phase-b1-fixture.mjs";

const origin = "https://fixture.example";
process.env.NEXT_PUBLIC_SITE_URL = origin;
process.env.STRIPE_PRICE_ID = "price_fixture_monthly";
const userId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const attemptId = "33333333-3333-4333-8333-333333333333";
const sessionId = "cs_test_FixtureOnly";
const subscriptionId = "sub_fixture";
const expiresAt = () => Math.floor(Date.now() / 1000) + 3_600;
const intent = { slug:"example-case", section:"documents" };
const published = { slug:intent.slug, case_status:"published", published_at:"2024-01-01" };
const active = { status:"active", current_period_end:"2099-01-01", stripe_subscription_id:subscriptionId };
const creating = { id:attemptId,user_id:userId,stripe_checkout_session_id:null,status:"creating" };
const openAttempt = { ...creating, stripe_checkout_session_id:sessionId,status:"open" };
const session = (fields={})=>({
  id:sessionId,url:"https://checkout.example/fixture",expires_at:expiresAt(),
  mode:"subscription",status:"open",payment_status:"unpaid",amount_total:299,
  client_reference_id:userId,metadata:{user_id:userId,checkout_attempt_id:attemptId},subscription:subscriptionId,...fields,
});
function chain(read) {
  const filters={};
  const q={
    select:()=>q,order:()=>q,limit:()=>q,
    eq:(key,val)=>{filters[key]=val;return q;},in:(key,val)=>{filters[key]=val;return q;},is:()=>q,
    insert:()=>{filters.insert=true;return q;},update:()=>{filters.update=true;return q;},
    maybeSingle:async()=>read(filters),single:async()=>read(filters),
    then:(yes,no)=>Promise.resolve(read(filters)).then(yes,no),
  };
  return q;
}

function fixture({ user=userId, attempt=openAttempt, currentSession=session(), isMember=false, unavailableCase=false }={}) {
  const calls = { create: [], retrieve: [], auth: [], lookup:[] };
  const supabase = {
    auth:{ getUser:async()=>({ data:{user:user?{id:user}:null}, error:null }) },
    from:table=>chain(filters=>{
      if (table==="cases") return { data:unavailableCase?null:{...published,slug:filters.slug}, error:null };
      if (table==="subscriptions") {
        calls.lookup.push(filters);
        return { data:isMember?[active]:[], error:null };
      }
      throw Error(table);
    }),
  };
  const admin = {from:table=>chain(filters=>{
    assert.equal(table,"checkout_attempts");
    if(filters.insert) return attempt ? {error:{code:"23505"}} : {data:creating};
    if(filters.update) return {data:{id:attemptId},error:null};
    if(filters.status==="completed") return {data:null,error:null};
    return {data:attempt,error:null};
  })};
  const stripe = {
    checkout:{sessions:{
      create:async (...params)=>{calls.create.push(params);return currentSession;},
      retrieve:async id=>{calls.retrieve.push(id);return currentSession;},
    }},
  };
  const cookieState={};
  const cookies={get:key=>cookieState[key]?{value:cookieState[key]}:undefined};
  const mocks={
    "@/lib/continuation":continuation,"@/lib/checkout-continuation":checkout,
    "@/lib/supabase/server":{createClient:async()=>supabase},
    "@/lib/supabase/admin":{supabaseAdmin:admin},"@/lib/stripe":{stripe},
    "next/headers":{cookies:async()=>cookies},
  };
  return {mocks,calls,cookieState,supabase,admin,stripe};
}

function start(fixture, body) {
  const {POST}=load("src/app/api/stripe/create-checkout-session/route.ts",fixture.mocks);
  return POST(new Request(origin+"/api/stripe/create-checkout-session",{
    method:"POST", body:body===undefined?undefined:JSON.stringify(body),
  }));
}

test("new checkout preserves the exact existing Stripe payload and idempotency key",async()=>{
  const f=fixture({attempt:null});
  const response=await start(f,{case:intent.slug,section:intent.section});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{checkoutUrl:session().url});
  assert.deepEqual(f.calls.create,[[
    {
      mode:"subscription",line_items:[{price:"price_fixture_monthly",quantity:1}],
      success_url:origin+"/membership/success?session_id={CHECKOUT_SESSION_ID}",
      cancel_url:origin+"/membership?checkout=canceled",
      customer:undefined,customer_email:undefined,
      client_reference_id:userId,metadata:{user_id:userId,checkout_attempt_id:attemptId},
      subscription_data:{metadata:{user_id:userId}},allow_promotion_codes:true,
    },{idempotencyKey:"crime-recordings:checkout-session:v1:"+attemptId},
  ]]);
  const header=response.headers.get("set-cookie");
  for(const text of ["Secure","HttpOnly","SameSite=lax","Path=/membership"]) assert(header.includes(text));
  assert(!header.includes(sessionId));
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  const state=checkout.getCheckoutIntent(response.cookies.get(checkout.checkoutIntentCookie)?.value);
  assert.deepEqual(state.caseIntent,intent);
  assert.equal(state.attemptId,attemptId);
});

test("reused checkout, interruption, and retry carry the latest explicit case without creating a Session",async()=>{
  const f=fixture();
  const first=await start(f,{case:intent.slug,section:intent.section});
  const second=await start(f,{case:"another-case",section:"photographs"});
  for (const response of [first,second]) assert.deepEqual(await response.json(),{checkoutUrl:session().url});
  assert.deepEqual(f.calls.retrieve,[sessionId,sessionId]);
  assert.equal(f.calls.create.length,0);
  assert.deepEqual(checkout.getCheckoutIntent(second.cookies.get(checkout.checkoutIntentCookie).value).caseIntent,{slug:"another-case",section:"photographs"});
});

test("direct checkout and manipulated case data clear stale intent without changing checkout eligibility",async()=>{
  const f=fixture();
  for(const body of [undefined,{case:"https://example.org",section:"documents"},{case:intent.slug,section:"open-file"}]){
    const result=await start(f,body);
    assert.equal(result.status,200);
    assert.equal(result.cookies.get(checkout.checkoutIntentCookie).maxAge,0);
  }
  assert.equal(f.calls.create.length,0);
});

test("existing members and requests without a verified login still cannot start checkout",async()=>{
  for(const [f,status] of [[fixture({isMember:true}),409],[fixture({user:null}),401]]){
    const result=await start(f,{case:intent.slug,section:intent.section});
    assert.equal(result.status,status);
    assert.deepEqual(f.calls.retrieve,[]);
    assert.deepEqual(f.calls.create,[]);
  }
});

function serializedIntent() {
  const shell=NextResponse.json({});
  checkout.setCheckoutIntent(shell.cookies,attemptId,intent,expiresAt());
  return shell.cookies.get(checkout.checkoutIntentCookie).value;
}
async function success(f, id=sessionId, value=serializedIntent()) {
  const request=new NextRequest(origin+"/membership/success?session_id="+id);
  if(value) request.cookies.set(checkout.checkoutIntentCookie,value);
  return load("src/app/membership/success/route.ts",f.mocks).GET(request);
}

test("success checks the owned attempt and Stripe association, then issues an opaque clean receipt",async()=>{
  const f=fixture();
  const response=await success(f);
  assert.equal(new URL(response.headers.get("location")).pathname,checkout.checkoutStatusPath);
  assert(!response.headers.get("location").includes(sessionId));
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  assert.equal(response.headers.get("referrer-policy"),"no-referrer");
  const stored=response.cookies.get(checkout.checkoutReceiptCookie);
  assert.equal(stored.path,checkout.checkoutStatusPath);
  assert.equal(stored.maxAge,1_800);
  assert.deepEqual(checkout.getCheckoutReceipt(stored.value).caseIntent,intent);
  assert.equal(response.cookies.get(checkout.checkoutIntentCookie).maxAge,0);
});

for (const [caseName, options, id] of [
  ["account switched", {user:otherId}, sessionId],
  ["Stripe owner mismatch", {currentSession:session({client_reference_id:otherId})}, sessionId],
  ["attempt metadata mismatch", {currentSession:session({metadata:{user_id:userId,checkout_attempt_id:otherId}})}, sessionId],
  ["multiple return identifiers", {}, sessionId+"&session_id="+sessionId],
  ["invalid return identifier", {}, "not-a-session"],
]) {
  test(caseName+" yields no checkout-specific receipt",async()=>{
    const response=await success(fixture(options),id);
    assert.equal(new URL(response.headers.get("location")).pathname,checkout.checkoutStatusPath);
    assert.equal(response.cookies.get(checkout.checkoutReceiptCookie).maxAge,0);
    assert(!response.headers.get("location").includes(sessionId));
  });
}

test("signed-out return goes to My Account sign-in and drops the checkout state",async()=>{
  const f=fixture({user:null});
  const response=await success(f);
  const href=new URL(response.headers.get("location"));
  assert.equal(href.pathname,"/login");
  assert.equal(href.searchParams.get("next"),"/account");
  assert.equal(response.cookies.get(checkout.checkoutReceiptCookie).maxAge,0);
  assert.deepEqual(f.calls.retrieve,[]);
});

test("unavailable case or missing cross-browser hint safely keeps the receipt without a case",async()=>{
  for(const response of [await success(fixture({unavailableCase:true})),await success(fixture(),sessionId,null)]){
    const state=checkout.getCheckoutReceipt(response.cookies.get(checkout.checkoutReceiptCookie)?.value);
    assert.equal(state.attemptId,attemptId);
    assert.equal(state.caseIntent,undefined);
  }
});

test("stale, malformed and foreign-attempt navigation values are ignored",async()=>{
  for(const value of [
    "invalid{",
    JSON.stringify({attemptId,expiresAt:1,caseIntent:intent}),
    JSON.stringify({attemptId,expiresAt:expiresAt(),caseIntent:{slug:"../account"}}),
    JSON.stringify({attemptId:otherId,expiresAt:expiresAt(),caseIntent:intent}),
    JSON.stringify({attemptId,expiresAt:Number.MAX_SAFE_INTEGER,caseIntent:intent}),
  ]){
    const response=await success(fixture(),sessionId,value);
    assert.equal(checkout.getCheckoutReceipt(response.cookies.get(checkout.checkoutReceiptCookie)?.value)?.caseIntent,undefined);
  }
});

for(const [label,checkoutFields,row,result] of [
  ["paid with eligible matching local subscription",{status:"complete",payment_status:"paid"},active,"active"],
  ["paid before webhook",{status:"complete",payment_status:"paid"},null,"paid-pending"],
  ["paid with another active subscription",{status:"complete",payment_status:"paid"},{...active,stripe_subscription_id:"sub_other"},"paid-pending"],
  ["paid with expired local period",{status:"complete",payment_status:"paid"},{...active,current_period_end:"2020-01-01"},"paid-pending"],
  ["payment pending despite complete session",{status:"complete",payment_status:"unpaid"},active,"processing"],
  ["open checkout even with paid indicator",{status:"open",payment_status:"paid"},active,"processing"],
  ["expired checkout",{status:"expired"},active,"unavailable"],
  ["verified zero-due completion",{status:"complete",payment_status:"no_payment_required",amount_total:0},active,"active"],
  ["zero-due completion while entitlement is pending",{status:"complete",payment_status:"no_payment_required",amount_total:0},null,"zero-due-pending"],
  ["unverified zero-due completion",{status:"complete",payment_status:"no_payment_required",amount_total:null},active,"processing"],
  ["verification unavailable",{status:"complete",payment_status:"paid"},undefined,"unavailable"],
]){
  test(label,async()=>{
    const supabase={from:table=>chain(filters=>{
      assert.equal(table,"subscriptions");
      assert.deepEqual(filters,{user_id:userId,stripe_subscription_id:subscriptionId});
      return {data:row??null,error:row===undefined?{message:"fixture outage"}:null};
    })};
    assert.equal(await checkout.checkoutMembershipStatus(supabase,userId,session(checkoutFields)),result);
  });
}

test("manual status check sees webhook convergence without creating another checkout",async()=>{
  let row=null;
  const supabase={from:()=>chain(()=>({data:row}))};
  const complete=session({status:"complete",payment_status:"paid"});
  assert.equal(await checkout.checkoutMembershipStatus(supabase,userId,complete),"paid-pending");
  row=active;
  assert.equal(await checkout.checkoutMembershipStatus(supabase,userId,complete),"active");
});
