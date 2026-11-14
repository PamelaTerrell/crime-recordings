"""Synthetic database assertions, not Stripe/JWT authenticity proof."""
import json
import time
import uuid
from datetime import datetime, timedelta


def run(m, before):
    check, sql, lit = m.check, m.sql, m.literal
    owner=m.Connection('postgres');server=m.Connection('service_role');other=m.Connection('service_role')
    observer=m.Connection('supabase_admin');customer=m.Connection('authenticated');anon=m.Connection('anon')
    auth_owner=m.Connection('supabase_auth_admin')
    users=[str(uuid.uuid4()) for _ in range(4)]
    u, stranger, admin, deleted_user=users
    sql('INSERT INTO auth.users(id) VALUES '+','.join('('+lit(i)+')' for i in users)+';')
    owner.query('INSERT INTO public.user_roles VALUES('+lit(admin)+",'admin'); INSERT INTO public.subscriptions VALUES("+lit(u)+",'cus_synthetic','sub_synthetic','active',now()+interval '1 month');")
    expected_subscription=m.baseline_snapshot()

    def call(name,*args):return 'SELECT public.'+name+'('+','.join(map(lit,args))+');'
    def commit(statement,connection=server):
        connection.query('BEGIN;');value=json.loads(connection.query(statement));connection.query('COMMIT;');return value
    def snapshot():
        return observer.query("SELECT jsonb_build_object('attempts',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.case_checkout_attempts t),'purchases',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.case_purchases t),'receipts',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.case_payment_event_receipts t));")
    def deny(statement,state='42501',constraint=None,connection=server):
        original=snapshot();connection.query('BEGIN;');connection.query(statement,state,constraint);connection.query('ROLLBACK;')
        check(snapshot()==original,'negative '+state+('/'+constraint if constraint else '')+' leaves all financial rows unchanged')
    def create(user=u,case=None):
        case=case or str(uuid.uuid4());attempt=str(uuid.uuid4());unique=uuid.uuid4().hex
        owner.query('INSERT INTO public.cases(id) VALUES('+lit(case)+') ON CONFLICT DO NOTHING;')
        server.query('INSERT INTO public.case_checkout_attempts(id,user_id,case_id,livemode) VALUES('+','.join(map(lit,[attempt,user,case,False]))+');')
        return dict(user=user,case=case,attempt=attempt,session='cs_'+unique,pi='pi_'+unique,event='evt_'+unique,time=observer.query('SELECT clock_timestamp();'))
    def facts(f,pi=True):
        return dict(session_id=f['session'],payment_intent_id=f['pi'] if pi else None,livemode=False,mode='payment',client_reference_id=f['user'],
                    metadata_attempt_id=f['attempt'],metadata_user_id=f['user'],metadata_case_id=f['case'],purchase_type='case_access_v2',
                    line_item_count=1,quantity=1,unit_amount=1499,amount_total=1499,currency='usd',discount_total=0,tax_total=0,amount_subtotal=1499,automatic_tax_enabled=False)
    def bind(f,pi=True):return commit(call('bind_case_checkout_session',f['attempt'],json.dumps(facts(f,pi))))
    def payment(f):return call('apply_case_payment_event',f['event'],'checkout.session.completed',f['time'],False,f['pi'],f['session'],'paid',1499,'usd',f['attempt'],None,None)
    def prepare(user=u,case=None):
        f=create(user,case);bind(f);return f
    def pay(f):
        result=commit(payment(f));f['purchase']=result.get('purchase_id');return result
    def stamp(f,seconds):
        value=f['time']
        if value[-3] in ('+','-') and value[-2:].isdigit():value+=':00'
        value=value.replace('T',' ')
        pattern='%Y-%m-%d %H:%M:%S'+('.%f' if '.' in value else '')+'%z'
        return (datetime.strptime(value,pattern)+timedelta(seconds=seconds)).isoformat()
    def event(f,kind,status,amount=1499,obj=None,event_id=None,event_type=None,created_at=None,canonical_status=None,version=None):
        obj=obj or ('re_' if kind=='refund' else 'dp_')+uuid.uuid4().hex
        event_id=event_id or 'evt_'+uuid.uuid4().hex
        event_type=event_type or ('refund.updated' if kind=='refund' else 'charge.dispute.created')
        # Existing favorable-closure fixtures follow their opening events by
        # 20 seconds; explicit overrides exercise stale/tied/newer chronology.
        created_at=created_at or (stamp(f,20) if status=='won' else f['time'])
        snapshot=json.dumps({'status':canonical_status or status,'version':version or server.query('SELECT public.claim_case_refund_observation();')}) if kind=='refund' else None
        return call('apply_case_payment_event',event_id,event_type,created_at,False,f['pi'],obj,status,amount,'usd',None,None,None,snapshot)
    def review(f,review_id=None,by=admin,reason='Independent current favorable outcome reviewed'):
        return call('restore_case_purchase',f['purchase'],review_id or str(uuid.uuid4()),by,reason)
    def row(f):return json.loads(owner.query('SELECT to_jsonb(p) FROM public.case_purchases p WHERE id='+lit(f['purchase'])+';'))
    def access(f,user=None,case=None):
        return owner.query('SELECT EXISTS(SELECT 1 FROM public.case_purchases p JOIN public.cases c ON c.id=p.case_id WHERE p.user_id='+lit(user or f['user'])+' AND p.case_id='+lit(case or f['case'])+" AND NOT p.livemode AND p.revoked_at IS NULL AND p.refunded_at IS NULL AND c.case_status='published' AND c.published_at<=clock_timestamp());")=='t'
    def wait(blocker,waiter):
        deadline=time.monotonic()+2
        while True:
            facts_observed=json.loads(observer.query('SELECT jsonb_build_object(\'blockers\',pg_blocking_pids('+str(waiter.pid)+'),\'wait\',(SELECT wait_event_type FROM pg_stat_activity WHERE pid='+str(waiter.pid)+'));'))
            if blocker.pid in facts_observed['blockers'] and facts_observed['wait']=='Lock':break
            m.require(time.monotonic()<deadline,'expected database lock wait missing');time.sleep(.02)
        print(json.dumps({'observed_wait':facts_observed}),flush=True)
        check(True,'real overlapping PostgreSQL lock wait')

    try:
        check(owner.query("SELECT NOT rolsuper AND rolbypassrls FROM pg_roles WHERE rolname=current_user;")=='t','stock migration owner is nonsuperuser with existing BYPASSRLS; no role attributes changed')
        check(owner.query("SELECT count(*)=3 AND bool_and(p.proowner=c.relowner AND p.prosecdef AND p.proconfig=ARRAY['search_path=\"\"']) FROM pg_proc p CROSS JOIN pg_class c WHERE c.oid='public.case_purchases'::regclass AND p.oid IN ('public.bind_case_checkout_session(uuid,jsonb)'::regprocedure,'public.apply_case_payment_event(text,text,timestamptz,boolean,text,text,text,integer,text,uuid,text,text,jsonb)'::regprocedure,'public.restore_case_purchase(uuid,uuid,uuid,text)'::regprocedure);")=='t','exact definer owner and empty search_path for all three narrow RPCs')
        check(owner.query("SELECT count(*)=3 AND bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public.case_purchases'::regclass,'public.case_checkout_attempts'::regclass,'public.case_payment_event_receipts'::regclass);")=='t','RLS enabled on exactly three financial tables')
        f=create();bind(f,False)
        check(owner.query('SELECT stripe_checkout_session_id IS NOT NULL AND stripe_payment_intent_id IS NULL FROM public.case_checkout_attempts WHERE id='+lit(f['attempt'])+';')=='t','Session can exist before PaymentIntent assignment')
        deny(payment(f),'23514','case_payment_binding')
        bind(f)
        check(pay(f)['outcome']=='payment_recorded' and access(f),'successful restricted server RPC COMMIT gives exact-case access')
        check(row(f)['stripe_charge_id'] is None,'Charge ID is not required for successful payment recording')
        check(not access(f,stranger) and not access(f,case=str(uuid.uuid4())),'payment does not authorize another user or case')
        check(row(f)['paid_at'] is not None and 'expires_at' not in row(f),'ongoing purchase preserves success-event timestamp without fixed expiry')
        original=snapshot();check(commit(payment(f))['outcome']=='duplicate' and snapshot()==original,'exact webhook replay has zero financial mutation')
        deny(call('apply_case_payment_event',f['event'],'checkout.session.completed',f['time'],False,f['pi'],f['session'],'paid',1499,'usd',f['attempt'],'ch_changed',None),'23514','case_event_conflict')
        deny(call('apply_case_payment_event',f['event'],'checkout.session.completed',f['time'],False,f['pi'],f['session'],'paid',1499,'usd',f['attempt'],None,'cus_changed'),'23514','case_event_conflict')
        deny('INSERT INTO public.case_checkout_attempts(user_id,case_id,livemode) VALUES('+','.join(map(lit,[u,f['case'],False]))+');','23514','case_already_owned')
        check(m.baseline_snapshot()==expected_subscription,'active subscriber can buy a case without altering subscription schema/policies/status')
        case_private=str(uuid.uuid4());owner.query('INSERT INTO public.cases(id,case_status,published_at) VALUES('+lit(case_private)+",'draft',NULL);")
        deny('INSERT INTO public.case_checkout_attempts(user_id,case_id,livemode) VALUES('+','.join(map(lit,[u,case_private,False]))+');','23514','case_not_available')

        customer.query('SET request.jwt.claim.sub='+lit(u)+'; SET request.jwt.claims='+lit(json.dumps({'sub':u,'role':'authenticated'}))+';')
        check(customer.query('SELECT auth.uid();')==u,'stock auth.uid reads synthetic SQL test claim; not a gateway proof')
        check(customer.query('SELECT id FROM public.case_purchases;')==f['purchase'],'customer SELECT exposes only own permitted purchase row')
        customer.query('SET request.jwt.claim.sub='+lit(stranger)+'; SET request.jwt.claims='+lit(json.dumps({'sub':stranger,'role':'authenticated'}))+';')
        check(customer.query('SELECT id FROM public.case_purchases;')=='','cross-user RLS hides purchase')
        for connection,statement in [(anon,'SELECT id FROM public.case_purchases;'),(customer,'SELECT stripe_payment_intent_id FROM public.case_purchases;'),
             (customer,'INSERT INTO public.case_purchases DEFAULT VALUES;'),(customer,'UPDATE public.case_purchases SET revoked_at=NULL;'),(customer,'DELETE FROM public.case_purchases;'),
             (customer,'SELECT * FROM public.case_payment_event_receipts;'),(customer,call('bind_case_checkout_session',f['attempt'],json.dumps(facts(f)))),
             (customer,payment(f)),(customer,review(f)),(server,'UPDATE public.case_purchases SET revoked_at=NULL;'),
             (server,'INSERT INTO public.case_payment_event_receipts DEFAULT VALUES;'),(server,'DELETE FROM public.case_payment_event_receipts;'),
             (server,'UPDATE public.case_checkout_attempts SET stripe_checkout_session_id=\'cs_forged\';')]:
            deny(statement,connection=connection)

        # Canonical terminal observations are nonfinancial, not fabricated Events.
        def terminal_facts(f,state='expired',pi=True):
            return dict(session_id=f['session'],payment_intent_id=f['pi'] if pi else None,
                        session_status=state,payment_status='unpaid',intent_status=('canceled' if state=='complete' else 'requires_payment_method') if pi else None,
                        amount_received=0 if pi else None,charge_id=None,charge_status=None,charge_paid=None,charge_captured=None)
        def terminal(f,proof=None):return call('reconcile_case_checkout_terminal',f['attempt'],json.dumps(proof or terminal_facts(f)))
        def observation_count(f):return observer.query('SELECT count(*) FROM public.case_checkout_reconciliations WHERE attempt_id='+lit(f['attempt'])+';')
        def claim(case):return call('claim_case_purchase_checkout',u,case,False,'price_local','acct_local','http://127.0.0.1:3000',False)
        for has_pi in (False,True):
            ended=create();bind(ended,has_pi);proof=terminal_facts(ended,pi=has_pi)
            before_receipts=observer.query('SELECT count(*) FROM public.case_payment_event_receipts;')
            check(commit(terminal(ended,proof))['state']=='expired','canonical unpaid expiry releases attempt without Event; PI='+str(has_pi))
            original=snapshot();commit(terminal(ended,proof))
            check(snapshot()==original and observation_count(ended)=='1','repeated recovery retains one immutable terminal observation')
            check(observer.query('SELECT count(*) FROM public.case_payment_event_receipts;')==before_receipts,'canonical expiry creates no financial Event receipt')
            next_attempt=commit(claim(ended['case']))
            check(next_attempt['id']!=ended['attempt'],'terminal expiry permits subsequent explicit checkout claim')
        for connection in (customer,anon):
            deny(terminal(ended,proof),connection=connection)
            deny('SELECT * FROM public.case_checkout_reconciliations;',connection=connection)
        deny("UPDATE public.case_checkout_reconciliations SET facts='{}';")
        deny('DELETE FROM public.case_checkout_reconciliations;')
        deny('INSERT INTO public.case_checkout_reconciliations DEFAULT VALUES;')
        closed=prepare();proof=terminal_facts(closed,'complete')
        check(commit(terminal(closed,proof))['state']=='failed','complete/unpaid already canceled intent releases as distinct failed state')
        check(commit(claim(closed['case']))['id']!=closed['attempt'],'terminal canceled payment permits a later explicit claim')
        for key,value,constraint in [('session_status','open','case_terminal_state'),('intent_status','requires_payment_method','case_terminal_state'),
                                     ('amount_received',1,'case_terminal_funds'),('payment_status','paid','case_terminal_binding'),
                                     ('session_id','cs_wrong','case_terminal_binding'),('charge_id','ch_unverified','case_terminal_funds')]:
            bad=dict(proof);bad[key]=value;deny(terminal(closed,bad),'23514',constraint)
        missing=dict(proof);del missing['amount_received'];deny(terminal(closed,missing),'23514','case_terminal_shape')
        extra=dict(proof);extra['event_id']='evt_fake';deny(terminal(closed,extra),'23514','case_terminal_shape')
        # Expiry-first, then late authoritative paid facts: original financial identity wins.
        late=prepare();commit(terminal(late));pay(late);original=snapshot()
        check(commit(terminal(late))['state']=='completed' and snapshot()==original,'paid fulfillment dominates stale terminal recovery')
        check(access(late),'late successful payment still fulfills original expired attempt')
        canceled_late=prepare();commit(terminal(canceled_late,terminal_facts(canceled_late,'complete')));pay(canceled_late)
        check(access(canceled_late),'late successful payment can supersede failed attempt with verified financial proof')
        rollback_terminal=prepare();original=snapshot()
        server.query('BEGIN;');server.query(terminal(rollback_terminal));server.query('ROLLBACK;')
        check(snapshot()==original and observation_count(rollback_terminal)=='0','terminal observation and lock release roll back atomically')
        # Real overlapping locks: terminal reconciliation and payment both acquire user/case then PI.
        racing=prepare();server.query('BEGIN;');server.query(terminal(racing));other.query('BEGIN;');other.send(payment(racing));wait(server,other)
        server.query('COMMIT;');r=json.loads(other.finish());other.query('COMMIT;');racing['purchase']=r['purchase_id']
        check(access(racing) and observation_count(racing)=='1','overlapping expiry-first and payment preserve exactly one paid entitlement')
        racing=prepare();server.query('BEGIN;');racing['purchase']=json.loads(server.query(payment(racing)))['purchase_id']
        other.query('BEGIN;');other.send(terminal(racing));wait(server,other);server.query('COMMIT;');r=json.loads(other.finish());other.query('COMMIT;')
        check(r['state']=='completed' and observation_count(racing)=='0' and access(racing),'overlapping payment-first cannot be downgraded by stale unpaid observation')
        racing=prepare();server.query('BEGIN;');server.query(terminal(racing));other.query('BEGIN;');other.send(terminal(racing));wait(server,other)
        server.query('COMMIT;');other.finish();other.query('COMMIT;')
        check(observation_count(racing)=='1','overlapping terminal recoveries create one observation')
        # A later genuine second payment is retained but cannot duplicate active ownership.
        first=prepare();commit(terminal(first));second=commit(claim(first['case']))
        replacement=dict(first,attempt=second['id'],session='cs_'+uuid.uuid4().hex,pi='pi_'+uuid.uuid4().hex,event='evt_'+uuid.uuid4().hex)
        bind(replacement);pay(replacement);pay(first)
        check(access(replacement) and row(first)['revocation_reason']=='duplicate_payment','late first payment after replacement preserves both histories and one active entitlement')
        check(owner.query("SELECT count(*)=2 AND count(*) FILTER(WHERE revoked_at IS NULL)=1 FROM public.case_purchases WHERE original_case_id="+lit(first['case'])+';')=='t','replacement/late-success race cannot duplicate active case access')
        check(m.baseline_snapshot()==expected_subscription,'terminal reconciliation does not change subscription state or schema')

        recovery=create();bind(recovery,False);bind(recovery);check(pay(recovery)['outcome']=='payment_recorded','interrupted Session persistence reconciles before fulfillment')
        for field,value in [('session_id','cs_wrong'),('metadata_user_id',stranger),('metadata_case_id',str(uuid.uuid4())),('metadata_attempt_id',str(uuid.uuid4())),
                            ('amount_total',1498),('quantity',2),('discount_total',1),('tax_total',1),('mode','subscription'),('livemode',True),('payment_intent_id','pi_wrong')]:
            bad=facts(recovery);bad[field]=value
            deny(call('bind_case_checkout_session',recovery['attempt'],json.dumps(bad)),'23514','case_session_binding')
        bad=facts(recovery);del bad['metadata_case_id'];deny(call('bind_case_checkout_session',recovery['attempt'],json.dumps(bad)),'23514','case_session_shape')
        bad=facts(recovery);bad['unexpected']='no';deny(call('bind_case_checkout_session',recovery['attempt'],json.dumps(bad)),'23514','case_session_shape')
        for amount,currency,pi in [(1498,'usd',recovery['pi']),(1499,'eur',recovery['pi']),(1499,'usd','pi_unrelated')]:
            deny(call('apply_case_payment_event','evt_'+uuid.uuid4().hex,'checkout.session.completed',recovery['time'],False,pi,recovery['session'],'paid',amount,currency,recovery['attempt']),
                 '23514','case_payment_shape' if amount!=1499 else 'case_event_shape' if currency!='usd' else 'case_payment_binding')
        deny(call('apply_case_payment_event',recovery['event'],'checkout.session.completed',recovery['time'],False,recovery['pi'],'cs_contradictory','paid',1499,'usd',recovery['attempt']),
             '23514','case_event_conflict')

        # Two actual payment assertions; first attempt is already completed when
        # the second external Session is represented, but neither is fulfilled yet.
        # This is duplicate-financial recovery, not a normal checkout recipe.
        a=prepare();server.query('UPDATE public.case_checkout_attempts SET status=\'completed\' WHERE id='+lit(a['attempt'])+';')
        duplicate=prepare(case=a['case']);pay(a);r=pay(duplicate)
        check(r['revocation_reason']=='duplicate_payment' and row(duplicate)['amount_paid_cents']==1499,'genuine second payment recorded revoked for review/refund')
        check(owner.query('SELECT count(*)=2 AND count(*) FILTER(WHERE revoked_at IS NULL)=1 FROM public.case_purchases WHERE original_case_id='+lit(a['case'])+';')=='t','both payment histories retained; one active entitlement')

        for amount in (1499,):
            refunded=prepare();pay(refunded);cmd=event(refunded,'refund','succeeded',amount)
            commit(cmd);check(not access(refunded) and row(refunded)['refunded_at'] is not None,'successful '+str(amount)+'-cent refund permanently revokes')
            original=snapshot();commit(cmd);commit(payment(refunded));check(snapshot()==original,'refund and late-success replay cannot change history/access')
            deny(review(refunded),'23514','case_review_refund')
            repurchase=prepare(case=refunded['case']);pay(repurchase)
            check(access(repurchase) and row(refunded)['refunded_at'] is not None,'repurchase gets new entitlement without restoring original refunded payment')
        partial=prepare();pay(partial);refund_id='re_'+uuid.uuid4().hex
        commit(event(partial,'refund','succeeded',500,refund_id))
        check(access(partial) and row(partial)['refund_review_required'] and row(partial)['refunded_amount_cents']==500,'partial refund flags manual review and retains entitlement')
        commit(event(partial,'refund','succeeded',500,refund_id))
        check(row(partial)['refunded_amount_cents']==500 and access(partial),'distinct events for same Refund object do not double count')
        deny(event(partial,'refund','succeeded',499,refund_id),'23514','case_event_conflict')
        commit(event(partial,'refund','succeeded',999))
        check(not access(partial) and row(partial)['refunded_amount_cents']==1499,'cumulative successful full refund revokes exact payment')
        taxed=create();bind(taxed,False);taxfacts=facts(taxed);taxfacts.update(tax_total=120,amount_total=1619,automatic_tax_enabled=True)
        commit(call('bind_case_checkout_session',taxed['attempt'],json.dumps(taxfacts)))
        taxed_payment=payment(taxed).replace("'paid',1499,", "'paid',1619,")
        taxed['purchase']=commit(taxed_payment)['purchase_id']
        check(access(taxed) and row(taxed)['tax_amount_cents']==120,'open Session permits final automatic tax calculation at 1499-cent subtotal')
        deny(call('bind_case_checkout_session',taxed['attempt'],json.dumps(facts(taxed))),'23514','case_session_binding')
        commit(event(taxed,'refund','succeeded',1499))
        check(access(taxed) and row(taxed)['refund_review_required'],'subtotal-only refund with outstanding tax is partial')
        commit(event(taxed,'refund','succeeded',120))
        check(not access(taxed),'successful full gross refund including tax revokes')
        before_payment=prepare();commit(event(before_payment,'refund','succeeded',1));pay(before_payment)
        check(access(before_payment) and row(before_payment)['refund_review_required'],'out-of-order partial refund retains paid entitlement for review')
        first=prepare();commit(event(first,'refund','succeeded'));pay(first)
        check(row(first)['refunded_at'] is not None and not access(first),'refund before success creates permanently revoked paid history')
        deny(review(first),'23514','case_review_refund')

        # Original signed facts and canonical observations are separate append-only rows.
        failed=prepare();pay(failed);refund='re_'+uuid.uuid4().hex
        old=event(failed,'refund','succeeded',1499,refund)
        commit(old);check(not access(failed),'canonical full success revokes before a later failure')
        immutable=owner.query("SELECT stripe_event_id,event_type,object_status FROM public.case_payment_event_receipts WHERE livemode=false AND stripe_payment_intent_id="+lit(failed['pi'])+" AND kind='refund';")
        failed_cmd=event(failed,'refund','failed',1499,refund,event_type='refund.failed')
        commit(failed_cmd);check(row(failed)['refunded_amount_cents']==0 and not access(failed),'failed full refund corrects total but requires authorized restoration')
        check(owner.query("SELECT stripe_event_id,event_type,object_status FROM public.case_payment_event_receipts WHERE livemode=false AND stripe_payment_intent_id="+lit(failed['pi'])+" AND kind='refund';")==immutable,'original successful event history stays immutable after failure')
        original=snapshot();commit(failed_cmd);check(snapshot()==original,'identical refund failure plus observation replay is idempotent')
        commit(old);check(row(failed)['refunded_amount_cents']==0,'older canonical success cannot override newer failure observation')
        commit(review(failed));check(access(failed) and row(failed)['refunded_at'] is None,'audited admin review restores payment after verified full-refund failure')
        check(owner.query("SELECT count(*)=1 FROM public.case_payment_event_receipts WHERE stripe_payment_intent_id="+lit(failed['pi'])+" AND kind='restore' AND reviewed_by="+lit(admin)+" AND review_reason IS NOT NULL;")=='t','refund correction has an immutable administrator review receipt')
        check(commit(review(failed,review_id=row(failed)['last_restoration_receipt_id']))['outcome']=='duplicate_review','refund restoration review replays without another grant')
        commit(event(failed,'refund','succeeded',1499,refund,canonical_status='failed'))
        check(access(failed) and row(failed)['refunded_amount_cents']==0,'late signed success with canonical failure cannot revoke restored access')

        stale=prepare();pay(stale);refund='re_'+uuid.uuid4().hex
        commit(event(stale,'refund','succeeded',1499,refund,canonical_status='failed'))
        check(access(stale) and row(stale)['refunded_amount_cents']==0,'stale success against canonical failure never revokes first-time access')
        notices=prepare();pay(notices)
        for status in ['pending','requires_action','failed','canceled']:
            commit(event(notices,'refund',status,100));check(access(notices) and row(notices)['refunded_amount_cents']==0,'canonical '+status+' notice does not revoke or count as refund')
        part=prepare();pay(part);refund='re_'+uuid.uuid4().hex
        commit(event(part,'refund','succeeded',500,refund));commit(event(part,'refund','failed',500,refund,event_type='refund.failed'))
        check(access(part) and row(part)['refunded_amount_cents']==0 and not row(part)['refund_review_required'],'failed partial refund clears its effective amount without access loss')
        pending=prepare();pay(pending);refund='re_'+uuid.uuid4().hex
        commit(event(pending,'refund','pending',1499,refund));commit(event(pending,'refund','succeeded',1499,refund))
        check(not access(pending) and row(pending)['refunded_amount_cents']==1499,'pending to canonical success counts once and revokes full gross')
        deny(review(pending),'23514','case_review_refund')
        # A new pending observation does not authorize restoration after full success.
        commit(event(pending,'refund','pending',1499,refund))
        deny(review(pending),'23514','case_review_refund')
        commit(event(pending,'refund','failed',1499,refund,event_type='refund.failed'))
        commit(event(pending,'refund','pending',1499,refund))
        deny(review(pending),'23514','case_review_refund')
        check(not access(pending),'historical failure does not authorize restoration of currently pending refund')
        blocked=prepare();pay(blocked);refund='re_'+uuid.uuid4().hex
        commit(event(blocked,'refund','succeeded',1499,refund));commit(event(blocked,'dispute','needs_response',obj='dp_'+uuid.uuid4().hex))
        commit(event(blocked,'refund','failed',1499,refund,event_type='refund.failed'))
        deny(review(blocked),'23514','case_review_outcome')
        check(not access(blocked),'refund failure never clears independent active dispute')
        replacement=prepare();pay(replacement);refund='re_'+uuid.uuid4().hex
        commit(event(replacement,'refund','succeeded',1499,refund));new_payment=prepare(case=replacement['case']);pay(new_payment)
        commit(event(replacement,'refund','failed',1499,refund,event_type='refund.failed'))
        deny(review(replacement),'23505','case_purchases_one_active_user_case')
        check(access(new_payment) and row(replacement)['revoked_at'] is not None,'refund correction cannot create a second active entitlement after repurchase')
        early_failure=prepare();refund='re_'+uuid.uuid4().hex
        commit(event(early_failure,'refund','succeeded',1499,refund,canonical_status='failed'));pay(early_failure)
        check(access(early_failure) and row(early_failure)['refunded_amount_cents']==0,'canonical failure before delayed fulfillment does not create a revoked purchase')
        tax_failure=create();bind(tax_failure,False);tax_facts=facts(tax_failure);tax_facts.update(tax_total=120,amount_total=1619,automatic_tax_enabled=True)
        commit(call('bind_case_checkout_session',tax_failure['attempt'],json.dumps(tax_facts)))
        tax_failure['purchase']=commit(payment(tax_failure).replace("'paid',1499,", "'paid',1619,"))['purchase_id'];refund='re_'+uuid.uuid4().hex
        commit(event(tax_failure,'refund','succeeded',1619,refund));commit(event(tax_failure,'refund','failed',1619,refund,event_type='refund.failed'))
        check(row(tax_failure)['refunded_amount_cents']==0 and not access(tax_failure),'failed tax-inclusive gross refund enters reviewed hold')
        commit(review(tax_failure));check(access(tax_failure) and row(tax_failure)['amount_paid_cents']==1619,'audited restoration preserves original tax-inclusive payment facts')
        # Reserve observations before retrieval and deliberately finish them backwards.
        overlap=prepare();pay(overlap);refund='re_'+uuid.uuid4().hex
        older=event(overlap,'refund','succeeded',500,refund)
        newer=event(overlap,'refund','pending',500,refund)
        commit(newer);commit(older)
        check(row(overlap)['refunded_amount_cents']==0,'out-of-order observation completion uses the later reservation, not commit time')
        deny(event(overlap,'refund','failed',501,refund,event_type='refund.failed'),'23514','case_event_conflict')
        deny('SELECT public.claim_case_refund_observation();',connection=customer)
        deny('SELECT public.claim_case_refund_observation();',connection=anon)
        deny("SELECT nextval('public.case_refund_observation_sequence');")
        deny(call('apply_case_payment_event','evt_missing_canonical','refund.failed',overlap['time'],False,overlap['pi'],refund,'failed',500,'usd'),'23514','case_refund_snapshot')
        version=server.query('SELECT public.claim_case_refund_observation();')
        commit(event(overlap,'refund','pending',1,'re_token_first',version=version))
        deny(event(overlap,'refund','pending',1,'re_token_other',version=version),'23514','case_refund_snapshot')
        # A distinct valid refund remains counted when another full-total component fails.
        components=prepare();pay(components);failed_component='re_'+uuid.uuid4().hex
        commit(event(components,'refund','succeeded',500,failed_component));commit(event(components,'refund','succeeded',999))
        commit(event(components,'refund','failed',500,failed_component,event_type='refund.failed'))
        check(row(components)['refunded_amount_cents']==999 and row(components)['refund_review_required'],'failed component preserves another valid successful partial refund')
        commit(review(components));check(access(components),'admin correction retains partial-refund distinction')
        dupfirst=prepare();server.query("UPDATE public.case_checkout_attempts SET status='completed' WHERE id="+lit(dupfirst['attempt'])+';');dupsecond=prepare(case=dupfirst['case']);pay(dupfirst);pay(dupsecond);refund='re_'+uuid.uuid4().hex
        commit(event(dupsecond,'refund','succeeded',1499,refund));commit(event(dupsecond,'refund','failed',1499,refund,event_type='refund.failed'))
        check(row(dupsecond)['revocation_reason']=='duplicate_payment','refund lifecycle never overwrites a duplicate-payment hold')
        deny(review(dupsecond),'23514','case_review_purchase')
        detached=prepare();pay(detached);refund='re_'+uuid.uuid4().hex
        commit(event(detached,'refund','succeeded',1499,refund));owner.query('DELETE FROM public.cases WHERE id='+lit(detached['case'])+';')
        commit(event(detached,'refund','failed',1499,refund,event_type='refund.failed'))
        deny(review(detached),'23514','case_review_detached')
        concurrent=prepare();pay(concurrent);refund='re_'+uuid.uuid4().hex
        old_observation=event(concurrent,'refund','succeeded',500,refund)
        new_observation=event(concurrent,'refund','pending',500,refund)
        server.query('BEGIN;');server.query(new_observation)
        other.query('BEGIN;');other.send(old_observation);wait(server,other)
        server.query('COMMIT;');other.finish();other.query('COMMIT;')
        check(row(concurrent)['refunded_amount_cents']==0,'real concurrent older refund completion cannot replace newer observation')

        disputed=prepare();pay(disputed);obj='dp_'+uuid.uuid4().hex
        opening=event(disputed,'dispute','needs_response',1499,obj)
        commit(opening);check(not access(disputed),'formal dispute immediately revokes')
        deny(review(disputed),'23514','case_review_outcome')
        won=event(disputed,'dispute','won',1499,obj,event_type='charge.dispute.closed');commit(won)
        check(not access(disputed),'favorable closure never automatically restores')
        deny(review(disputed,by=u),'42501','case_review_admin')
        deny(review(disputed,reason=''),'23514','case_review_shape')
        rid=str(uuid.uuid4());review_cmd=review(disputed,rid);commit(review_cmd)
        check(access(disputed),'documented admin review plus favorable closure restores eligible dispute')
        original=snapshot();commit(review_cmd);check(snapshot()==original,'restoration operation replay is idempotent')
        commit(opening);commit(event(disputed,'dispute','under_review',None,obj,event_type='charge.dispute.updated'))
        check(access(disputed),'late duplicate/update of reviewed dispute does not incorrectly revoke')
        commit(event(disputed,'dispute','needs_response',1499))
        check(not access(disputed),'new dispute object revokes restored purchase')
        commit(review_cmd);check(not access(disputed),'old review replay cannot restore a newly disputed purchase')

        # Focused post-restoration regression fixtures: synthetic Stripe facts,
        # fixed event chronology, real RPC transactions and immutable receipts.
        def restored():
            f=prepare();f['time']='2026-01-01T00:00:00+00:00';pay(f);obj='dp_'+uuid.uuid4().hex
            commit(event(f,'dispute','needs_response',1499,obj,created_at=stamp(f,10)))
            favorable=event(f,'dispute','won',1499,obj,event_type='charge.dispute.closed',created_at=stamp(f,20));commit(favorable)
            command=review(f);commit(command);m.require(access(f),'restored regression fixture must be authorized')
            return f,obj,favorable,command

        favorable,obj,won_cmd,review_cmd=restored();original=snapshot()
        check(commit(won_cmd)['outcome']=='duplicate' and snapshot()==original and access(favorable),
              'post-review exact favorable event replay preserves access and all financial rows')
        prior_purchase=row(favorable)
        commit(event(favorable,'dispute','won',1499,obj,event_type='charge.dispute.closed',created_at=stamp(favorable,20)))
        check(row(favorable)==prior_purchase and access(favorable),'distinct favorable notification for reviewed object does not revoke or renew')
        for status in ('needs_response','under_review'):
            cmd=event(favorable,'dispute',status,1499,obj,event_type='charge.dispute.updated',created_at=stamp(favorable,15))
            commit(cmd)
            check(row(favorable)==prior_purchase and access(favorable),'strictly older out-of-order '+status+' is historical after reviewed won closure')
        original=snapshot();commit(cmd);check(snapshot()==original,'historical lifecycle notification exact replay is idempotent')

        for offset in (10,20,30):
            conflict,obj,won_cmd,review_cmd=restored();prior_purchase=row(conflict)
            adverse=event(conflict,'dispute','lost',1499,obj,event_type='charge.dispute.closed',created_at=stamp(conflict,offset))
            commit(adverse)
            check(not access(conflict) and row(conflict)['revocation_reason']=='dispute' and row(conflict)['paid_at']==prior_purchase['paid_at'],
                  'contradictory lost closure revokes restored purchase; event offset='+str(offset))
            check(owner.query("SELECT count(*) FILTER(WHERE object_status='won')=1 AND count(*) FILTER(WHERE object_status='lost')=1 FROM public.case_payment_event_receipts WHERE livemode=false AND stripe_payment_intent_id="+lit(conflict['pi'])+" AND kind='dispute' AND event_type='charge.dispute.closed';")=='t',
                  'both contradictory terminal facts retained for reconciliation; offset='+str(offset))
            original=snapshot();commit(adverse);check(snapshot()==original,'contradictory lost replay is idempotent; offset='+str(offset))
            commit(won_cmd);commit(event(conflict,'dispute','won',1499,obj,event_type='charge.dispute.closed',created_at=stamp(conflict,40)))
            check(not access(conflict),'favorable replay/new closure cannot automatically clear terminal conflict; offset='+str(offset))
            check(commit(review_cmd)['currently_revoked'] is True and not access(conflict),'old admin review replay cannot clear contradictory lost; offset='+str(offset))
            deny(review(conflict),'23514','case_review_outcome')

        updated,obj,won_cmd,review_cmd=restored()
        commit(event(updated,'dispute','lost',1499,obj,event_type='charge.dispute.updated',created_at=stamp(updated,30)))
        check(not access(updated),'newly adverse updated/lost also revokes reviewed dispute')
        deny(review(updated),'23514','case_review_outcome')
        for offset in (20,30):
            uncertain,obj,won_cmd,review_cmd=restored()
            commit(event(uncertain,'dispute','under_review',1499,obj,event_type='charge.dispute.updated',created_at=stamp(uncertain,offset)))
            check(not access(uncertain),'equal/newer lifecycle event fails closed; offset='+str(offset))
            deny(review(uncertain),'23514','case_review_outcome')
            commit(event(uncertain,'dispute','won',1499,obj,event_type='charge.dispute.closed',created_at=stamp(uncertain,40)))
            check(not access(uncertain),'later favorable closure still requires a new documented admin review')
            commit(review(uncertain));check(access(uncertain),'new documented review can follow unambiguous favorable closure without conflicting lost')

        new_dispute,obj,won_cmd,review_cmd=restored()
        commit(event(new_dispute,'dispute','needs_response',1499,created_at=stamp(new_dispute,10)))
        check(not access(new_dispute),'different dispute object revokes even with older timestamp than reviewed object')
        for amount in (1499,):
            refund_after,obj,won_cmd,review_cmd=restored()
            commit(event(refund_after,'refund','succeeded',amount,created_at=stamp(refund_after,30)))
            commit(won_cmd);commit(event(refund_after,'dispute','won',1499,obj,event_type='charge.dispute.closed',created_at=stamp(refund_after,40)))
            check(not access(refund_after) and row(refund_after)['refunded_at'] is not None and row(refund_after)['revocation_reason']=='refund',
                  'successful '+str(amount)+'-cent refund remains permanent after restored-dispute favorable notifications')
            deny(review(refund_after),'23514','case_review_refund')

        after_restore=prepare();pay(after_restore);obj='du_'+uuid.uuid4().hex
        commit(event(after_restore,'dispute','needs_response',1499,obj));commit(event(after_restore,'dispute','won',1499,obj,event_type='charge.dispute.closed'));commit(review(after_restore))
        commit(event(after_restore,'refund','succeeded',1499));commit(event(after_restore,'dispute','won',1499,obj,event_type='charge.dispute.closed'))
        check(row(after_restore)['revocation_reason']=='refund' and not access(after_restore),'refund after restoration permanently dominates later dispute events')
        deny(review(after_restore),'23514','case_review_refund')
        lost=prepare();pay(lost);obj='dp_'+uuid.uuid4().hex
        commit(event(lost,'dispute','lost',1499,obj,event_type='charge.dispute.closed'));deny(review(lost),'23514','case_review_outcome')
        check(not access(lost),'out-of-order first lost closure cannot grant access')
        notices=prepare();pay(notices)
        for status in ('warning_needs_response','warning_under_review','warning_closed','prevented'):
            commit(event(notices,'dispute',status,1499,event_type='charge.dispute.updated'))
        for status in ('pending','requires_action','failed','canceled'):commit(event(notices,'refund',status))
        check(access(notices) and owner.query("SELECT count(*)=4 FROM public.case_payment_event_receipts WHERE stripe_payment_intent_id="+lit(notices['pi'])+" AND kind='dispute_notice';")=='t','inquiries/warnings recorded for review without automatic revocation or a new notification service')

        # Failed restoration must roll back its newly inserted review receipt.
        original_dispute=prepare();pay(original_dispute);obj='dp_'+uuid.uuid4().hex
        commit(event(original_dispute,'dispute','needs_response',1499,obj));new_owner=prepare(case=original_dispute['case']);pay(new_owner)
        commit(event(original_dispute,'dispute','won',1499,obj,event_type='charge.dispute.closed'))
        deny(review(original_dispute),'23505','case_purchases_one_active_user_case')

        transaction=prepare();original=snapshot()
        server.query('BEGIN;');server.query(payment(transaction));server.query('SELECT 1/0;','22012');server.query('ROLLBACK;')
        check(snapshot()==original,'post-write transaction failure rolls back receipt, payment and attempt update together')
        pay(transaction)
        deletion=prepare(deleted_user);pay(deletion)
        auth_owner.query('DELETE FROM auth.users WHERE id='+lit(deleted_user)+';')
        check(row(deletion)['user_id'] is None and not access(deletion) and row(deletion)['stripe_payment_intent_id']==deletion['pi'],'Auth-owner deletion detaches access and preserves payment history')
        check(owner.query('SELECT original_user_id='+lit(deleted_user)+'::uuid AND user_id IS NULL FROM public.case_checkout_attempts WHERE id='+lit(deletion['attempt'])+';')=='t','original audit identity retained without relinking')
        case_delete=prepare();pay(case_delete);owner.query('DELETE FROM public.cases WHERE id='+lit(case_delete['case'])+';')
        check(row(case_delete)['case_id'] is None and row(case_delete)['original_case_id']==case_delete['case'] and not access(case_delete),'case deletion detaches access without erasing original case/payment history')

        # Two real sessions: attempt contention.
        case=str(uuid.uuid4());owner.query('INSERT INTO public.cases(id) VALUES('+lit(case)+');')
        server.query('BEGIN;');server.query('INSERT INTO public.case_checkout_attempts(user_id,case_id,livemode) VALUES('+','.join(map(lit,[u,case,False]))+');')
        other.query('BEGIN;');other.send('INSERT INTO public.case_checkout_attempts(user_id,case_id,livemode) VALUES('+','.join(map(lit,[u,case,False]))+');')
        wait(server,other);server.query('COMMIT;');other.finish('23505','case_checkout_attempts_one_live_user_case');other.query('ROLLBACK;')
        check(True,'parallel attempts retain exactly one live user/case attempt')
        concurrent=prepare();statement=payment(concurrent)
        server.query('BEGIN;');server.query(statement);other.query('BEGIN;');other.send(statement)
        wait(server,other);server.query('COMMIT;');r=json.loads(other.finish());other.query('COMMIT;')
        check(r['outcome']=='duplicate','concurrent duplicate webhook has one fulfillment/receipt')
        first=prepare();server.query('BEGIN;');server.query(event(first,'refund','succeeded'));other.query('BEGIN;');other.send(payment(first))
        wait(server,other);server.query('COMMIT;');r=json.loads(other.finish());other.query('COMMIT;');first['purchase']=r['purchase_id']
        check(not access(first) and row(first)['refunded_at'] is not None,'concurrent refund-first serializes before fulfillment')
        first=prepare();server.query('BEGIN;');r=json.loads(server.query(payment(first)));first['purchase']=r['purchase_id'];other.query('BEGIN;');other.send(event(first,'refund','succeeded'))
        wait(server,other);server.query('COMMIT;');other.finish();other.query('COMMIT;')
        check(not access(first),'concurrent payment-first then refund commits permanent revocation')
        a=prepare();server.query('UPDATE public.case_checkout_attempts SET status=\'completed\' WHERE id='+lit(a['attempt'])+';')
        b=prepare(case=a['case']);server.query('BEGIN;');server.query(payment(a));other.query('BEGIN;');other.send(payment(b))
        wait(server,other);server.query('COMMIT;');r=json.loads(other.finish());other.query('COMMIT;');b['purchase']=r['purchase_id']
        check(r['revocation_reason']=='duplicate_payment' and row(b)['revoked_at'] is not None and
              owner.query('SELECT count(*)=2 AND count(*) FILTER(WHERE revoked_at IS NULL)=1 FROM public.case_purchases WHERE original_case_id='+lit(a['case'])+';')=='t',
              'concurrent distinct genuine payments retain both histories and one entitlement')
        first=prepare();server.query('BEGIN;');server.query(payment(first));other.query('BEGIN;');other.send(payment(first));wait(server,other)
        server.query('ROLLBACK;');r=json.loads(other.finish());other.query('COMMIT;');first['purchase']=r['purchase_id']
        check(access(first),'waiting transaction recovers after winner rollback')

        # Existing FK row locks serialize physical deletion without Auth helpers.
        for deletion_wins,rollback in [(True,False),(False,False),(True,True)]:
            user=str(uuid.uuid4());sql('INSERT INTO auth.users(id) VALUES('+lit(user)+');');f=prepare(user)
            if deletion_wins:
                auth_owner.query('BEGIN;');auth_owner.query('DELETE FROM auth.users WHERE id='+lit(user)+';')
                server.query('BEGIN;');server.send(payment(f));wait(auth_owner,server)
                auth_owner.query('ROLLBACK;' if rollback else 'COMMIT;')
                r=json.loads(server.finish());server.query('COMMIT;');f['purchase']=r['purchase_id']
            else:
                server.query('BEGIN;');r=json.loads(server.query(payment(f)));f['purchase']=r['purchase_id']
                auth_owner.query('BEGIN;');auth_owner.send('DELETE FROM auth.users WHERE id='+lit(user)+';');wait(server,auth_owner)
                server.query('COMMIT;');auth_owner.finish();auth_owner.query('COMMIT;')
            check(access(f)==rollback and (row(f)['user_id'] is None)==(not rollback),
                  'deletion/payment race preserves detached history; deletion_first='+str(deletion_wins)+' rollback='+str(rollback))

        serial=prepare();server.query('BEGIN ISOLATION LEVEL REPEATABLE READ;');server.query('SELECT pg_current_snapshot();');r=commit(payment(serial),other)
        server.query(payment(serial),'40001');server.query('ROLLBACK;');retry=commit(payment(serial))
        check(retry['outcome']=='duplicate','real 40001 whole-transaction retry preserves committed result')
        # Phase C durable checkout claims and non-fulfilling Session receipts.
        claim_case=str(uuid.uuid4());owner.query('INSERT INTO public.cases(id) VALUES('+lit(claim_case)+');')
        claim=call('claim_case_purchase_checkout',u,claim_case,False,'price_local','acct_local','http://127.0.0.1:3000',False)
        server.query('BEGIN;');claimed=json.loads(server.query(claim));other.query('BEGIN;');other.send(claim)
        wait(server,other);server.query('COMMIT;');same=json.loads(other.finish());other.query('COMMIT;')
        check(claimed['id']==same['id'] and claimed['stripe_price_id']=='price_local','concurrent checkout claims atomically return one durable fixed-config attempt')
        check(commit(claim)['id']==claimed['id'],'checkout claim replay reuses same attempt')
        deny('UPDATE public.case_checkout_attempts SET stripe_price_id=\'price_changed\' WHERE id='+lit(claimed['id'])+';','23514','case_attempt_identity',connection=owner)
        pending=prepare()
        unpaid=call('apply_case_payment_event','evt_'+uuid.uuid4().hex,'checkout.session.completed',pending['time'],False,pending['pi'],pending['session'],'unpaid',1499,'usd',pending['attempt'])
        commit(unpaid);commit(unpaid)
        failed=call('apply_case_payment_event','evt_'+uuid.uuid4().hex,'checkout.session.async_payment_failed',pending['time'],False,pending['pi'],pending['session'],'failed',1499,'usd',pending['attempt'])
        commit(failed)
        check(not access(pending) and owner.query('SELECT status FROM public.case_checkout_attempts WHERE id='+lit(pending['attempt'])+';')=='open','unpaid completion and asynchronous failure record receipts without access or second-session release')
        async_paid=call('apply_case_payment_event','evt_'+uuid.uuid4().hex,'checkout.session.async_payment_succeeded',pending['time'],False,pending['pi'],pending['session'],'paid',1499,'usd',pending['attempt'])
        pending['purchase']=commit(async_paid)['purchase_id'];commit(async_paid)
        check(access(pending),'verified delayed asynchronous success fulfills exactly once after notices')
        canceled=create();bind(canceled)
        cancellation=call('apply_case_payment_event','evt_'+uuid.uuid4().hex,'checkout.session.async_payment_failed',canceled['time'],False,canceled['pi'],canceled['session'],'failed_canceled',1499,'usd',canceled['attempt'])
        commit(cancellation);commit(cancellation)
        check(owner.query('SELECT status FROM public.case_checkout_attempts WHERE id='+lit(canceled['attempt'])+';')=='expired','verified canonical cancellation plus signed failure releases attempt idempotently')
        replacement=commit(call('claim_case_purchase_checkout',u,canceled['case'],False,'price_local','acct_local','http://127.0.0.1:3000',False))
        check(replacement['id']!=canceled['attempt'],'replacement checkout receives a fresh durable identity only after confirmed cancellation')
        empty=create();bind(empty,False)
        expiration=call('apply_case_payment_event','evt_'+uuid.uuid4().hex,'checkout.session.expired',empty['time'],False,'unassigned:'+empty['session'],empty['session'],'expired',1499,'usd',empty['attempt'])
        commit(expiration);commit(expiration)
        check(owner.query('SELECT status FROM public.case_checkout_attempts WHERE id='+lit(empty['attempt'])+';')=='expired','verified no-PaymentIntent expiry records one transactional receipt and releases the inactive attempt')
        mixed=prepare();pay(mixed);commit(event(mixed,'dispute','needs_response'));commit(event(mixed,'refund','succeeded',1))
        check(not access(mixed) and row(mixed)['revocation_reason']=='dispute' and row(mixed)['refund_review_required'],'partial refund never clears an independent dispute suspension')
        overflow=prepare();pay(overflow);deny(event(overflow,'refund','succeeded',1500),'23514','case_event_shape')
        check(m.baseline_snapshot()==expected_subscription,'all financial tests preserve independent subscription schema, RLS and fixture status')
    finally:
        for conn in (owner,server,other,observer,customer,anon,auth_owner):conn.close()
