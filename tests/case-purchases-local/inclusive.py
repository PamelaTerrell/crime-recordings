"""Synthetic migration32/upgrade assertions; no Stripe connections."""
import json,uuid

def run(m):
    lit=m.literal;check=m.check
    owner=m.Connection('postgres');service=m.Connection('service_role');client=m.Connection('authenticated')
    def call(name,*args):return 'SELECT public.'+name+'('+','.join(map(lit,args))+');'
    def execute(c,s):
        v=c.query(s)
        if not v:return None
        try:return json.loads(v)
        except (ValueError,TypeError):return v
    def denied(c,s,code='23514'):
        c.query('BEGIN;');c.query(s,code);c.query('ROLLBACK;');check(True,'pricing boundary rejects '+code)
    def snapshot():return owner.query("SELECT jsonb_build_object('attempts',(SELECT jsonb_agg(to_jsonb(x)-'pricing_model' ORDER BY id) FROM public.case_checkout_attempts x),'purchases',(SELECT jsonb_agg(to_jsonb(x)-'pricing_model' ORDER BY id) FROM public.case_purchases x),'receipts',(SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM public.case_payment_event_receipts x));")
    def make(model,tax):
        user,case=str(uuid.uuid4()),str(uuid.uuid4());m.sql('INSERT INTO auth.users(id) VALUES('+lit(user)+'); SET ROLE postgres; INSERT INTO public.cases(id) VALUES('+lit(case)+');')
        a=execute(service,call('claim_case_purchase_checkout_priced',user,case,False,'price_local','acct_local','http://127.0.0.1:3000',True,model))
        suffix=uuid.uuid4().hex
        f=dict(session_id='cs_'+suffix,payment_intent_id='pi_'+suffix,livemode=False,mode='payment',client_reference_id=user,metadata_attempt_id=a['id'],metadata_user_id=user,metadata_case_id=case,purchase_type='case_access_v2',line_item_count=1,quantity=1,unit_amount=1499,amount_subtotal=1499,amount_total=1499 if model=='inclusive' else 1499+tax,currency='usd',discount_total=0,tax_total=tax,automatic_tax_enabled=True)
        return a,f,'evt_'+suffix
    def bind(a,f):return call('bind_case_checkout_session',a['id'],json.dumps(f))
    def pay(a,f,e):return call('apply_case_payment_event',e,'checkout.session.completed','2026-11-09T12:00:00Z',False,f['payment_intent_id'],f['session_id'],'paid',f['amount_total'],'usd',a['id'],'ch_'+e,None)
    try:
        before=snapshot();subs=m.baseline_snapshot();catalog=m.public_catalog_snapshot()
        body=(m.ROOT/'supabase/migrations/20261109000000_case_purchase_inclusive_pricing.sql').read_text().strip()
        m.sql('SET ROLE postgres; BEGIN;\n'+body.replace('\nBEGIN;\n','\n',1)[:-len('COMMIT;')]+'\nROLLBACK;')
        check(m.public_catalog_snapshot()==catalog,'migration32 rollback restores migration31 catalog')
        m.sql('SET ROLE postgres;\n'+body)
        check(snapshot()==before,'upgrade preserves prior amounts, identities, receipts and entitlements')
        for table in ['case_checkout_attempts','case_purchases']:
            check(owner.query('SELECT bool_and(pricing_model=\'exclusive\') FROM public.'+table+';')=='t','historical rows explicitly exclusive: '+table)
            check(owner.query('SELECT relrowsecurity FROM pg_class WHERE oid='+lit('public.'+table)+'::regclass;')=='t','RLS preserved: '+table)
        check(m.baseline_snapshot()==subs,'upgrade preserves subscription schema, rows, privileges and policies')
        for role in ['anon','authenticated']:
            check(owner.query("SELECT NOT has_function_privilege("+lit(role)+",'public.claim_case_purchase_checkout_priced(uuid,uuid,boolean,text,text,text,boolean,text)','EXECUTE');")=='t','priced claim inaccessible to '+role)
        denied(client,call('claim_case_purchase_checkout_priced',str(uuid.uuid4()),str(uuid.uuid4()),False,'price_local','acct_local','http://127.0.0.1:3000',True,'inclusive'),'42501')
        for model,tax in [('inclusive',120),('inclusive',0),('exclusive',120),('exclusive',0),('inclusive',1499)]:
            a,f,e=make(model,tax);check(a['pricing_model']==model,'claim persists '+model)
            again=execute(service,call('claim_case_purchase_checkout_priced',a['user_id'],a['case_id'],False,'price_other','acct_other','http://127.0.0.1:3001',False,'exclusive' if model=='inclusive' else 'inclusive'))
            check(again==a,'repeated claim preserves config and attempt identity')
            denied(owner,'UPDATE public.case_checkout_attempts SET pricing_model='+lit('exclusive' if model=='inclusive' else 'inclusive')+' WHERE id='+lit(a['id'])+';')
            denied(service,bind(a,{**f,'amount_total':f['amount_total']+1}))
            execute(service,bind(a,f))
            if model=='inclusive' and tax==120:
                evidence={'id':e,'type':'checkout.session.completed','created':1794225600,'livemode':False,'account':None,'api_version':None,'data':{'object':{'id':f['session_id'],'object':'checkout.session','mode':'payment','status':'complete','payment_status':'paid','metadata':{'purchase_type':'case_access_v2','case_checkout_attempt_id':a['id'],'user_id':a['user_id'],'case_id':a['case_id']}}}}
                archive=call('archive_case_purchase_event',a['id'],json.dumps(evidence));op=service.query(archive)
                check(service.query(archive)==op,'inclusive archive duplicate retains one recovery operation')
                lease=execute(service,call('claim_case_purchase_operation','acct_local',False,op))
                check(execute(service,call('claim_case_purchase_operation','acct_local',False,op)) is None,'inclusive operation cannot be claimed concurrently')
                execute(service,call('finish_case_purchase_operation',op,lease['lease_token'],'retry','{}','stripe_read_unavailable'))
                check(owner.query('SELECT state FROM public.case_purchase_operations WHERE id='+lit(op)+';')=='retry','inclusive read outage retains retryable work without entitlement')
                check(owner.query('SELECT count(*) FROM public.case_purchase_event_inbox WHERE event_id='+lit(e)+';')=='1','inclusive genuine-shaped synthetic projection remains archived')
                service.close();service=m.Connection('service_role')
                owner.query('UPDATE public.case_purchase_operations SET next_run_at=clock_timestamp() WHERE id='+lit(op)+';')
                lease=execute(service,call('claim_case_purchase_operation','acct_local',False,op))
                check(lease['id']==op,'inclusive recovery resumes persisted operation after connection restart')
            check(owner.query('SELECT count(*) FROM public.case_purchases WHERE checkout_attempt_id='+lit(a['id'])+';')=='0','binding unpaid Session grants no access')
            execute(service,pay(a,f,e))
            if model=='inclusive' and tax==120:
                execute(service,call('finish_case_purchase_operation',op,lease['lease_token'],'done','{}',None))
            p=execute(owner,'SELECT to_jsonb(p) FROM public.case_purchases p WHERE checkout_attempt_id='+lit(a['id'])+';')
            check(p['pricing_model']==model and p['amount_paid_cents']==f['amount_total'] and p['tax_amount_cents']==tax,'gross/tax persisted separately: '+model)
            old=snapshot();execute(service,pay(a,f,e));check(snapshot()==old,'duplicate paid event changes no receipt or entitlement')
            for column,value in [('pricing_model',lit('exclusive' if model=='inclusive' else 'inclusive')),('tax_amount_cents','tax_amount_cents+1')]:denied(owner,'UPDATE public.case_purchases SET '+column+'='+value+' WHERE id='+lit(p['id'])+';')
            if model=='inclusive' and tax==120:
                obs=dict(payment_intent_id=f['payment_intent_id'],currency='usd',amount=1500,status='succeeded',paid=True,captured=True,refunded_amount=0,disputed=False)
                denied(service,call('apply_case_purchase_observation',a['id'],'charge','ch_'+e,json.dumps(obs)))
                version=service.query('SELECT public.claim_case_refund_observation();')
                q=call('apply_case_payment_event','evt_refund_'+e,'refund.created','2026-11-09T12:01:00Z',False,f['payment_intent_id'],'re_'+e,'succeeded',1499,'usd',None,None,None,json.dumps({'status':'succeeded','version':version}))
                execute(service,q);p=execute(owner,'SELECT to_jsonb(p) FROM public.case_purchases p WHERE id='+lit(p['id'])+';')
                check(p['refunded_amount_cents']==1499 and p['revoked_at'] is not None,'full refund revokes actual inclusive payment')
                old=snapshot();execute(service,q);check(snapshot()==old,'duplicate inclusive refund idempotent')
                execute(service,pay(a,f,e));check(snapshot()==old,'delayed paid event cannot reverse refund')
        a,f,e=make('inclusive',1500);denied(service,bind(a,f))
        check(m.baseline_snapshot()==subs,'pricing/refund tests preserve subscriptions')
        check('restoration_enabled' in owner.query("SELECT pg_get_functiondef('public.commit_case_purchase_restoration(uuid)'::regprocedure);"),'restoration hard denial retained')
    finally:
        for c in [owner,service,client]:c.close()
