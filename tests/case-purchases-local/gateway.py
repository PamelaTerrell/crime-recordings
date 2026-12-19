"""Real local GoTrue + PostgREST boundary in the database's network=none namespace.
No host ports, external network, host mounts or existing project resources.
"""
import base64
import hashlib
import hmac
import json
import secrets
import time
import uuid

SECRET = secrets.token_urlsafe(48)
CHILDREN = []


def token(role):
    def enc(value):
        return base64.urlsafe_b64encode(json.dumps(value,separators=(',',':')).encode()).decode().rstrip('=')
    body=enc({'alg':'HS256','typ':'JWT'})+'.'+enc({'role':role,'iss':'supabase','aud':'authenticated','exp':int(time.time())+3600})
    sig=base64.urlsafe_b64encode(hmac.new(SECRET.encode(),body.encode(),hashlib.sha256).digest()).decode().rstrip('=')
    return body+'.'+sig


def request(m, port, path, method='GET', data=None, bearer=None):
    args=['exec','-i',m.CONTAINER,'curl','--silent','--show-error','--max-time','10','--write-out','\n%{http_code}',
          '--request',method,'http://127.0.0.1:'+str(port)+path,'--header','Content-Type: application/json']
    if bearer:args+=['--header','Authorization: Bearer '+bearer]
    if data is not None:args+=['--data-binary','@-']
    try:
        raw=m.docker(*args,data=json.dumps(data) if data is not None else None)
    except RuntimeError:
        raise RuntimeError("Isolated local HTTP transport unavailable") from None
    body,code=raw.rsplit('\n',1)
    return int(code),json.loads(body) if body else None


def prepare(m):
    m.sql('ALTER DATABASE '+m.DATABASE+' OWNER TO postgres; CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION supabase_auth_admin; ALTER ROLE supabase_auth_admin PASSWORD '+m.literal(m.PASSWORD)+'; ALTER ROLE authenticator PASSWORD '+m.literal(m.PASSWORD)+'; GRANT anon,authenticated,service_role TO authenticator;')
    for suffix,image,values in [
        ('auth','public.ecr.aws/supabase/gotrue:v2.197.0',{
            'GOTRUE_API_HOST':'127.0.0.1','GOTRUE_API_PORT':'9999','API_EXTERNAL_URL':'http://127.0.0.1:9999',
            'GOTRUE_SITE_URL':'http://127.0.0.1:3000','GOTRUE_DB_DRIVER':'postgres','DB_NAMESPACE':'auth',
            'GOTRUE_DB_DATABASE_URL':'postgresql://supabase_auth_admin:'+m.PASSWORD+'@127.0.0.1:5432/'+m.DATABASE+'?sslmode=disable',
            'GOTRUE_JWT_SECRET':SECRET,'GOTRUE_JWT_AUD':'authenticated','GOTRUE_JWT_DEFAULT_GROUP_NAME':'authenticated',
            'GOTRUE_JWT_ADMIN_ROLES':'service_role','GOTRUE_MAILER_AUTOCONFIRM':'true','GOTRUE_DISABLE_SIGNUP':'false','GOTRUE_LOG_LEVEL':'error',
        }),
        ('rest','public.ecr.aws/supabase/postgrest:v16.4',{
            'PGRST_DB_URI':'postgresql://authenticator:'+m.PASSWORD+'@127.0.0.1:5432/'+m.DATABASE+'?sslmode=disable',
            'PGRST_DB_SCHEMAS':'public','PGRST_DB_ANON_ROLE':'anon','PGRST_JWT_SECRET':SECRET,
            'PGRST_SERVER_HOST':'127.0.0.1','PGRST_SERVER_PORT':'3000','PGRST_LOG_LEVEL':'error',
        }),
    ]:
        m.docker('image','inspect',image)
        name=m.CONTAINER+'-'+suffix;CHILDREN.append(name)
        args=['run','--pull','never','-d','--name',name,'--label','cr.phase-ab='+m.SUFFIX,'--network','container:'+m.CONTAINER]
        for key,value in values.items():args+=['-e',key+'='+value]
        args.append(image);m.docker(*args)
    deadline=time.monotonic()+55
    while True:
        try:
            if request(m,9999,'/health')[0]==200:break
        except (RuntimeError,ValueError):pass
        if time.monotonic()>deadline:
            diagnostics=m.docker('logs',CHILDREN[0]).replace(m.PASSWORD,'[synthetic password]').replace(SECRET,'[synthetic secret]')
            raise AssertionError('Local GoTrue did not start: '+diagnostics[-3500:])
        time.sleep(.25)
    m.check(True,'genuine isolated GoTrue started; no host port or external network')


def run(m):
    # Reload only this new disposable PostgREST instance after its local DDL.
    m.sql("NOTIFY pgrst,'reload schema';")
    deadline=time.monotonic()+8
    while True:
        try:
            if request(m,3000,'/cases?select=id&limit=1')[0]==200:break
        except (RuntimeError,ValueError):pass
        m.require(time.monotonic()<deadline,'isolated PostgREST schema unavailable');time.sleep(.1)
    users=[]
    for _ in range(2):
        email='local-'+uuid.uuid4().hex+'@example.invalid';password=secrets.token_urlsafe(24)
        status,signup=request(m,9999,'/signup','POST',{'email':email,'password':password})
        m.require(status==200 and signup.get('access_token'),'local Auth signup failed')
        status,session=request(m,9999,'/token?grant_type=password','POST',{'email':email,'password':password})
        m.require(status==200 and session.get('access_token'),'local Auth password session failed')
        status,verified=request(m,9999,'/user',bearer=session['access_token'])
        m.require(status==200 and verified['id']==session['user']['id'],'genuine Auth user verification failed')
        users.append((session['user']['id'],session['access_token']))
    m.check(True,'two synthetic accounts signed up, logged in and verified through real local Auth HTTP')
    uid,jwt=users[0];case=str(uuid.uuid4());m.sql('SET ROLE postgres; INSERT INTO public.cases(id) VALUES('+m.literal(case)+');')
    cfg={'p_user_id':uid,'p_case_id':case,'p_livemode':False,'p_price_id':'price_local','p_account_id':'acct_local','p_origin':'http://127.0.0.1:3000','p_automatic_tax':False}
    status,attempt=request(m,3000,'/rpc/claim_case_purchase_checkout','POST',cfg,token('service_role'))
    m.require(status==200 and attempt.get('user_id')==uid,'trusted checkout claim through PostgREST failed')
    for bearer in (None,jwt,users[1][1]):
        status,_=request(m,3000,'/rpc/claim_case_purchase_checkout','POST',cfg,bearer)
        m.check(status in (401,403),'anonymous/customer cannot call financial claim RPC over real PostgREST')
    status,rows=request(m,3000,'/case_checkout_attempts?select=id,user_id,case_id',bearer=jwt)
    m.check(status==200 and rows==[{'id':attempt['id'],'user_id':uid,'case_id':case}],'real Auth JWT exposes only its own allowlisted attempt')
    status,rows=request(m,3000,'/case_checkout_attempts?select=id&user_id=eq.'+uid,bearer=users[1][1])
    m.check(status==200 and rows==[],'other real Auth JWT cannot read another purchaser attempt')
    status,_=request(m,3000,'/case_checkout_attempts?select=stripe_checkout_session_id',bearer=jwt)
    m.check(status==403,'real Auth JWT cannot read private Stripe Session identifier')
    status,_=request(m,3000,'/case_purchases','POST',{'user_id':uid,'case_id':case},jwt)
    m.check(status==403,'real Auth JWT cannot insert a purchase')
    status,_=request(m,3000,'/case_payment_event_receipts?select=id',bearer=jwt)
    m.check(status==403,'real Auth JWT cannot read financial event receipts')
    status,rows=request(m,3000,'/public_case_document_catalog?select=*')
    m.check(status==200 and len(rows[0])==13 and rows[0]['title']=='Sensitive document' and rows[0]['description'] is None,'anonymous real PostgREST preserves 13-column sensitive document masking')
    facts={'session_id':'cs_gateway','payment_intent_id':'pi_gateway','livemode':False,'mode':'payment','client_reference_id':uid,
           'metadata_attempt_id':attempt['id'],'metadata_user_id':uid,'metadata_case_id':case,'purchase_type':'case_access_v2',
           'line_item_count':1,'quantity':1,'unit_amount':1499,'amount_subtotal':1499,'amount_total':1499,'currency':'usd',
           'discount_total':0,'tax_total':0,'automatic_tax_enabled':False}
    status,_=request(m,3000,'/rpc/bind_case_checkout_session','POST',{'p_attempt_id':attempt['id'],'p_facts':facts},token('service_role'))
    m.require(status==200,'synthetic Stripe fixture binding over service PostgREST failed')
    payment={'p_event_id':'evt_gateway','p_event_type':'checkout.session.completed','p_event_created_at':attempt['created_at'],
             'p_livemode':False,'p_payment_intent_id':'pi_gateway','p_object_id':'cs_gateway','p_object_status':'paid',
             'p_amount_cents':1499,'p_currency':'usd','p_attempt_id':attempt['id']}
    status,recorded=request(m,3000,'/rpc/apply_case_payment_event','POST',payment,token('service_role'))
    m.require(status==200 and recorded.get('purchase_id'),'synthetic Stripe fixture payment over service PostgREST failed')
    status,rows=request(m,3000,'/case_purchases?select=id,user_id,case_id',bearer=jwt)
    m.check(status==200 and rows==[{'id':recorded['purchase_id'],'user_id':uid,'case_id':case}],'genuine buyer JWT reads its own paid exact-case row through RLS')
    status,rows=request(m,3000,'/case_purchases?select=id&user_id=eq.'+uid,bearer=users[1][1])
    m.check(status==200 and rows==[],'genuine stranger JWT cannot read the buyer purchase even with an explicit user filter')
    status,_=request(m,3000,'/rpc/apply_case_payment_event','POST',payment,jwt)
    m.check(status==403,'genuine buyer JWT cannot fulfill or replay its own payment')
    status,_=request(m,3000,'/case_purchases?select=stripe_payment_intent_id',bearer=jwt)
    m.check(status==403,'genuine buyer JWT cannot select private payment identifiers')
    status,_=request(m,3000,'/case_checkout_attempts?select=id',bearer=jwt[:-8]+'tampered')
    m.check(status==401,'PostgREST rejects a tampered genuine Auth JWT')

    # C4D uses actual Auth-issued user tokens, not client-supplied reviewer IDs.
    for bearer in (None,jwt,users[1][1]):
        status,_=request(m,3000,'/rpc/case_purchase_admin_context','POST',{},bearer)
        m.check(status in (401,403),'C4D nonadministrator cannot invoke financial admin context over PostgREST')
    m.sql('SET ROLE postgres; INSERT INTO public.user_roles(user_id,role) VALUES('+m.literal(uid)+",'admin'),("+m.literal(users[1][0])+",'editor');")
    status,actor=request(m,3000,'/rpc/case_purchase_admin_context','POST',{},jwt)
    m.check(status==200 and actor==uid,'C4D genuine administrator JWT determines RPC actor')
    status,_=request(m,3000,'/rpc/case_purchase_admin_context','POST',{},users[1][1])
    m.check(status==403,'C4D genuine editor JWT has no financial access')
    status,_=request(m,3000,'/user_roles','POST',{'user_id':users[1][0],'role':'admin'},users[1][1])
    m.check(status==403,'C4D editor cannot self-promote in isolated RLS fixture')
    status,detail=request(m,3000,'/rpc/case_purchase_lookup','POST',{'p_identifier':attempt['id']},jwt)
    m.check(status==200 and detail['attempt']['id']==attempt['id'],'C4D administrator exact lookup through real PostgREST')
    operation={'p_id':str(uuid.uuid4()),'p_attempt_id':attempt['id'],'p_action':'refresh','p_reason':'Investigate isolated financial refresh','p_revision':detail['revision']}
    status,op=request(m,3000,'/rpc/request_case_purchase_operation','POST',operation,jwt)
    m.check(status==200 and op['state']=='queued','C4D actual user JWT creates bound financial operation request')
    forged=dict(operation,p_reviewed_by=uid);status,_=request(m,3000,'/rpc/request_case_purchase_operation','POST',forged,jwt)
    m.check(status in (400,404),'C4D RPC cannot accept forged reviewer parameter')
    status,_=request(m,3000,'/rpc/restore_case_purchase','POST',{'p_purchase_id':recorded['purchase_id'],'p_review_id':str(uuid.uuid4()),'p_reviewed_by':uid,'p_reason':'Bypass must never succeed'},token('service_role'))
    m.check(status==403,'C4D direct privileged restoration signature is removed over PostgREST')
    status,_=request(m,3000,'/case_purchase_observations?select=*',bearer=jwt)
    m.check(status==403,'C4D even administrator JWT cannot bypass narrow audit read RPCs')
    status,_=request(m,3000,'/rpc/case_purchase_lookup','POST',{'p_identifier':attempt['id']},jwt[:-8]+'tampered')
    m.check(status==401,'C4D forged administrator JWT is rejected by real gateway')
    m.sql('SET ROLE postgres; UPDATE public.user_roles SET role=\'editor\' WHERE user_id='+m.literal(uid)+';')
    status,_=request(m,3000,'/rpc/case_purchase_operation_status','POST',{'p_id':op['id']},jwt)
    m.check(status==403,'C4D revoked role cannot read queued financial operation with still-valid JWT')
