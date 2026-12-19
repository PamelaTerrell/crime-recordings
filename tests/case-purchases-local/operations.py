"""C4D real PostgreSQL boundaries. All financial objects are synthetic fixtures."""
import json,uuid

def run(m):
    owner=m.Connection('postgres');other=m.Connection('service_role');observer=m.Connection('supabase_admin');service=m.Connection('service_role');admin=m.Connection('authenticated');editor=m.Connection('authenticated');customer=m.Connection('authenticated');anon=m.Connection('anon')
    lit=m.literal;check=m.check
    def call(name,*args):return 'SELECT public.'+name+'('+','.join(map(lit,args))+');'
    def execute(c,sql):
        value=c.query(sql)
        if not value:return None
        try:return json.loads(value)
        except json.JSONDecodeError:return str(uuid.UUID(value))
    def denied(c,sql,state='42501'):c.query('BEGIN;');c.query(sql,state);c.query('ROLLBACK;');check(True,'C4D denies '+state+' at database boundary')
    subscription_before=m.baseline_snapshot()
    ids=[str(uuid.uuid4()) for _ in range(3)]
    try:
        m.sql('INSERT INTO auth.users(id) VALUES '+','.join('('+lit(x)+')' for x in ids)+'; SET ROLE postgres; INSERT INTO public.user_roles VALUES('+lit(ids[0])+",'admin'),("+lit(ids[1])+",'editor');")
        for c,uid in zip([admin,editor,customer],ids):c.query('SET request.jwt.claim.sub='+lit(uid)+"; SET request.jwt.claim.role='authenticated'; SET request.jwt.claims="+lit(json.dumps({'sub':uid,'role':'authenticated'}))+';')
        check(execute(admin,'SELECT to_jsonb(public.case_purchase_admin_context());')==ids[0],'C4D derives administrator identity from verified request claims')
        for c in [editor,customer,anon,service]:denied(c,'SELECT public.case_purchase_admin_context();')
        case=str(uuid.uuid4());m.sql('SET ROLE postgres; INSERT INTO public.cases(id) VALUES('+lit(case)+');')
        a=execute(service,call('claim_case_purchase_checkout',ids[2],case,False,'price_local','acct_local','http://127.0.0.1:3000',False));aid=a['id']
        detail=execute(admin,call('case_purchase_lookup',aid));check(detail['attempt']['id']==aid and detail['restoration_enabled'] is False,'C4D admin exact lookup and MFA blocker')
        for c in [editor,customer,anon,service]:denied(c,call('case_purchase_lookup',aid))
        for c in [admin,customer,anon]:
            for table in ['case_purchase_operations','case_purchase_observations','case_purchase_event_inbox']:denied(c,'SELECT * FROM public.'+table+';')
        def req(action='refresh',reason='Investigate synthetic payment state',rid=None,snapshot=None,revision=None):return call('request_case_purchase_operation',rid or str(uuid.uuid4()),aid,action,reason,revision or execute(admin,call('case_purchase_lookup',aid))['revision'],snapshot)
        rid=str(uuid.uuid4());command=req(rid=rid);op=execute(admin,command);check(execute(admin,command)==op,'C4D request replay preserves immutable actor and operation identity')
        denied(admin,req(rid=rid,reason='Different conflicting reason'),'23514')
        denied(admin,req(reason='short'),'22023')
        denied(editor,command);denied(customer,command);denied(service,command)
        for fn in ['claim_case_purchase_operation','finish_case_purchase_operation','commit_case_purchase_restoration','archive_case_purchase_event','apply_case_purchase_observation']:
            check(owner.query("SELECT NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AND NOT has_function_privilege('anon',p.oid,'EXECUTE') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname="+lit(fn)+';')=='t','C4D worker RPC is not client callable: '+fn)
        check(owner.query("SELECT NOT has_function_privilege('service_role','public.restore_case_purchase(uuid,uuid,uuid,text)','EXECUTE');")=='t','C4D removes forged-reviewer direct service restoration path')
        claimed=execute(service,call('claim_case_purchase_operation','acct_local',False,rid));lease=claimed['lease_token']
        check(claimed['actor_id']==ids[0] and claimed['state']=='running','C4D worker binds current administrator and lease')
        check(execute(service,call('claim_case_purchase_operation','acct_local',False,rid)) is None,'C4D concurrent claim cannot duplicate active lease')
        denied(service,call('finish_case_purchase_operation',rid,str(uuid.uuid4()),'done','{}',None),'40001')
        execute(service,call('finish_case_purchase_operation',rid,lease,'continue',json.dumps({'phase':'refunds','after':'re_cursor'}),None))
        claimed=execute(service,call('claim_case_purchase_operation','acct_local',False,rid));check(claimed['cursor']['after']=='re_cursor','C4D durable cursor resumes a bounded slice')
        execute(service,call('finish_case_purchase_operation',rid,claimed['lease_token'],'done',json.dumps({'complete':True}),None))
        snapshot=owner.query('SELECT id FROM public.case_purchase_observations WHERE operation_id='+lit(rid)+" AND kind='snapshot';")
        restore=execute(admin,req(action='restore',snapshot=snapshot));check(restore['state']=='needs_review','C4D restoration request remains disabled without recent verified MFA')
        before=owner.query('SELECT count(*) FROM public.case_payment_event_receipts;')
        check(execute(service,call('commit_case_purchase_restoration',restore['id']))['restoration_enabled'] is False,'C4D commit cannot bypass MFA blocker')
        check(owner.query('SELECT count(*) FROM public.case_payment_event_receipts;')==before,'C4D blocked restoration never creates a financial receipt')
        for table in ['case_purchase_observations','case_purchase_event_inbox']:
            denied(service,'UPDATE public.'+table+" SET "+('facts' if table.endswith('observations') else 'evidence')+"='{}';")
        denied(owner,"UPDATE public.case_purchase_observations SET facts='{}';")
        denied(owner,'DELETE FROM public.case_purchase_observations;')
        # Revoke role after request, before claim: no job is returned to Stripe worker.
        # Another admin fixture avoids the intentional six-requests/minute limit.
        owner.query('UPDATE public.user_roles SET role=\'editor\' WHERE user_id='+lit(ids[0])+';')
        denied(admin,call('case_purchase_lookup',aid))
        owner.query('UPDATE public.user_roles SET role=\'admin\' WHERE user_id='+lit(ids[0])+';')
        queued=execute(admin,req());owner.query('UPDATE public.user_roles SET role=\'editor\' WHERE user_id='+lit(ids[0])+';')
        check(execute(service,call('claim_case_purchase_operation','acct_local',False,queued['id'])) is None,'C4D role revocation prevents privileged execution')
        check(owner.query('SELECT last_error FROM public.case_purchase_operations WHERE id='+lit(queued['id'])+';')=='role_revoked','C4D role-revocation failure is durably visible')
        owner.query('UPDATE public.user_roles SET role=\'admin\' WHERE user_id='+lit(ids[0])+';')
        def new_attempt():
            cid=str(uuid.uuid4());owner.query('INSERT INTO public.cases(id) VALUES('+lit(cid)+');')
            a=execute(service,call('claim_case_purchase_checkout',ids[2],cid,False,'price_local','acct_local','http://127.0.0.1:3000',False));sid='cs_'+uuid.uuid4().hex;pi='pi_'+uuid.uuid4().hex;ch='ch_'+uuid.uuid4().hex
            facts=dict(session_id=sid,payment_intent_id=pi,livemode=False,mode='payment',client_reference_id=ids[2],metadata_attempt_id=a['id'],metadata_user_id=ids[2],metadata_case_id=cid,purchase_type='case_access_v2',line_item_count=1,quantity=1,unit_amount=1499,amount_total=1499,currency='usd',discount_total=0,tax_total=0,amount_subtotal=1499,automatic_tax_enabled=False)
            execute(service,call('bind_case_checkout_session',a['id'],json.dumps(facts)))
            return dict(a=a,aid=a['id'],sid=sid,pi=pi,ch=ch,cid=cid)
        def pay(f):return execute(service,call('apply_case_payment_event','evt_'+uuid.uuid4().hex,'checkout.session.completed',f['a']['created_at'],False,f['pi'],f['sid'],'paid',1499,'usd',f['aid'],f['ch'],None))
        def purchase(f):return execute(owner,'SELECT to_jsonb(p) FROM public.case_purchases p WHERE checkout_attempt_id='+lit(f['aid'])+';')
        def observe(f,kind,status,amount=1499,obj=None,**extra):
            proof=dict(payment_intent_id=f['pi'],currency='usd',amount=amount,status=status)
            if kind=='charge':proof.update(paid=True,captured=True,refunded_amount=0,disputed=False)
            else:proof['charge_id']=f['ch']
            proof.update(extra);v=service.query('SELECT public.claim_case_refund_observation();') if kind=='refund' else None
            return execute(service,call('apply_case_purchase_observation',f['aid'],kind,obj or ('re_' if kind=='refund' else 'dp_' if kind=='dispute' else 'ch_')+uuid.uuid4().hex,json.dumps(proof),int(v) if v else None,None,None))
        # Observation-before-fulfillment: the purchase INSERT trigger must enforce it.
        f=new_attempt();refund='re_'+uuid.uuid4().hex;observe(f,'refund','succeeded',obj=refund);pay(f)
        check(purchase(f)['refunded_amount_cents']==1499 and purchase(f)['revoked_at'] is not None,'C4D canonical full refund before fulfillment cannot grant active access')
        check(owner.query('SELECT count(*) FROM public.case_payment_event_receipts WHERE stripe_payment_intent_id='+lit(f['pi'])+" AND kind IN ('refund','refund_notice','refund_snapshot');")=='0','C4D canonical observation fabricates no financial Event receipt')
        observe(f,'refund','failed',obj=refund)
        check(purchase(f)['refunded_amount_cents']==0 and purchase(f)['revoked_at'] is not None,'C4D failed refund recalculates amount but never restores automatically')
        for kind,status,amount in [('refund','pending',1499),('refund','succeeded',500),('dispute','needs_response',1499),('dispute','won',1499),('dispute','lost',1499),('dispute','unknown_state',1499)]:
            f=new_attempt();pay(f);observe(f,kind,status,amount)
            row=purchase(f)
            if kind=='refund':check(row['revoked_at'] is None and row['refund_review_required']==(amount==500),'C4D pending/partial refund preserves existing policy without clearing independent holds')
            else:check(row['revoked_at'] is not None,'C4D canonical dispute '+status+' requires review; never automatic restoration')
            denied(service,call('restore_case_purchase',row['id'],str(uuid.uuid4()),ids[0],'Do not bypass authenticated MFA workflow'))
        f=new_attempt();pay(f);observe(f,'dispute','needs_response');observe(f,'refund','succeeded',500)
        check(purchase(f)['revoked_at'] is not None,'C4D partial refund cannot clear independent dispute hold')
        f=new_attempt();pay(f);observe(f,'charge','succeeded',disputed=True)
        check(purchase(f)['revoked_at'] is not None,'C4D adverse charge flag reapplies hold before dispute Event')
        f=new_attempt();pay(f);observe(f,'dispute','won');observe(f,'dispute','needs_response')
        check(purchase(f)['revoked_at'] is not None,'C4D new adverse observation after favorable one reapplies hold')
        # Reserve in read order, commit in reverse order: newer refund facts win.
        f=new_attempt();pay(f);obj='re_'+uuid.uuid4().hex;v1=int(service.query('SELECT public.claim_case_refund_observation();'));v2=int(service.query('SELECT public.claim_case_refund_observation();'))
        proof=dict(payment_intent_id=f['pi'],currency='usd',amount=500,status='failed',charge_id=f['ch'])
        execute(service,call('apply_case_purchase_observation',f['aid'],'refund',obj,json.dumps(proof),v2,None,None));proof['status']='succeeded'
        execute(service,call('apply_case_purchase_observation',f['aid'],'refund',obj,json.dumps(proof),v1,None,None))
        check(purchase(f)['refunded_amount_cents']==0,'C4D older canonical completion cannot overwrite newer refund state')
        denied(service,call('apply_case_purchase_observation',f['aid'],'refund','re_conflict',json.dumps(proof),v1,None,None),'23514')
        # Mixed legacy Event snapshots and new canonical observations share one
        # reservation order. Initial fulfillment differs from restoring a stored hold.
        f=new_attempt();obj='re_'+uuid.uuid4().hex;v1=service.query('SELECT public.claim_case_refund_observation();')
        execute(service,call('apply_case_payment_event','evt_'+uuid.uuid4().hex,'refund.updated',f['a']['created_at'],False,f['pi'],obj,'succeeded',1499,'usd',None,None,None,json.dumps({'status':'succeeded','version':v1})))
        observe(f,'refund','failed',obj=obj);pay(f)
        check(purchase(f)['refunded_amount_cents']==0 and purchase(f)['revoked_at'] is None,'C4D newer canonical failed refund dominates stale Event snapshot before first fulfillment')
        # Authentic Event archive is allowlisted and immutable; system operation has no forged admin.
        f=new_attempt();e=dict(id='evt_'+uuid.uuid4().hex,type='checkout.session.completed',created=1700000000,livemode=False,account=None,api_version=None,data={'object':{'id':f['sid'],'object':'checkout.session','mode':'payment','status':'complete','payment_status':'paid','metadata':{'purchase_type':'case_access_v2','case_checkout_attempt_id':f['aid'],'user_id':ids[2],'case_id':f['cid']}}})
        archived=execute(service,call('archive_case_purchase_event',f['aid'],json.dumps(e)))
        check(execute(service,call('archive_case_purchase_event',f['aid'],json.dumps(e)))==archived,'C4D duplicate genuine Event projection creates one durable operation')
        check(owner.query('SELECT actor_id IS NULL FROM public.case_purchase_operations WHERE id='+lit(archived)+';')=='t','C4D system event processing does not impersonate administrator')
        altered=json.loads(json.dumps(e));altered['data']['object']['payment_status']='unpaid';denied(service,call('archive_case_purchase_event',f['aid'],json.dumps(altered)),'23514')
        altered=json.loads(json.dumps(e));altered['data']['object']['client_secret']='not_allowed';denied(service,call('archive_case_purchase_event',f['aid'],json.dumps(altered)),'23514')
        denied(owner,"UPDATE public.case_purchase_event_inbox SET evidence='{}';")
        # Crash: expired lease gets a fresh token; old worker cannot commit.
        c=execute(service,call('claim_case_purchase_operation','acct_local',False,archived));oldlease=c['lease_token']
        owner.query('UPDATE public.case_purchase_operations SET lease_until=clock_timestamp()-interval \'1 second\' WHERE id='+lit(archived)+';')
        c=execute(service,call('claim_case_purchase_operation','acct_local',False,archived));check(c['lease_token']!=oldlease and c['failures']==1,'C4D crash lease recovery advances token and failure count')
        denied(service,call('finish_case_purchase_operation',archived,oldlease,'done','{}',None),'40001')
        for n in range(7):
            execute(service,call('finish_case_purchase_operation',archived,c['lease_token'],'retry','{}','transport_unavailable'))
            owner.query('UPDATE public.case_purchase_operations SET next_run_at=clock_timestamp()-interval \'1 second\' WHERE id='+lit(archived)+';')
            if n<6:c=execute(service,call('claim_case_purchase_operation','acct_local',False,archived))
        check(owner.query('SELECT state FROM public.case_purchase_operations WHERE id='+lit(archived)+';')=='needs_review','C4D escalates after eight failed/crashed attempts')
        aged=str(uuid.uuid4());owner.query('INSERT INTO public.case_purchase_operations(id,attempt_id,action,reason,expected_revision,created_at) VALUES('+','.join(map(lit,[aged,f['aid'],'refresh','Review old synthetic pending work','fixture']))+",clock_timestamp()-interval '25 hours');")
        check(execute(service,call('claim_case_purchase_operation','acct_local',False,aged)) is None,'C4D twenty-four-hour limit escalates without financial processing')
        # Scheduler is a bounded function, not an activated production schedule.
        check(execute(service,call('schedule_case_purchase_refresh','acct_wrong',False))==0,'C4D scheduler cannot cross configured account boundary')
        check(execute(service,call('schedule_case_purchase_refresh','acct_local',False))<=5,'C4D scheduler seeds at most five known local payment refreshes')
        # A scheduled retry must not silently restart exhausted work.
        scheduled=execute(owner,"SELECT to_jsonb(o) FROM public.case_purchase_operations o WHERE actor_id IS NULL AND action='refresh' AND state='queued' LIMIT 1;")
        if scheduled:
            owner.query("UPDATE public.case_purchase_operations SET state='needs_review',last_error='retry_exhausted',updated_at=clock_timestamp() WHERE id="+lit(scheduled['id'])+';')
            execute(service,call('schedule_case_purchase_refresh','acct_local',False))
            check(owner.query('SELECT count(*) FROM public.case_purchase_operations WHERE attempt_id='+lit(scheduled['attempt_id'])+" AND state IN ('queued','running','retry');")=='0','C4D scheduler does not automatically recreate exhausted work')
        def payment_sql(f):return call('apply_case_payment_event','evt_'+uuid.uuid4().hex,'checkout.session.completed',f['a']['created_at'],False,f['pi'],f['sid'],'paid',1499,'usd',f['aid'],f['ch'],None)
        def observe_sql(f):
            v=int(service.query('SELECT public.claim_case_refund_observation();'))
            return call('apply_case_purchase_observation',f['aid'],'refund','re_'+uuid.uuid4().hex,json.dumps(dict(payment_intent_id=f['pi'],currency='usd',amount=1499,status='succeeded',charge_id=f['ch'])),v,None,None)
        def wait(blocker,waiter):
            import time
            end=time.monotonic()+2
            while blocker.pid not in json.loads(observer.query('SELECT to_jsonb(pg_blocking_pids('+str(waiter.pid)+'));')):
                m.require(time.monotonic()<end,'C4D expected overlapping financial lock wait');time.sleep(.02)
        # Actual concurrent transactions, not sequential simulations.
        f=new_attempt();obs=observe_sql(f);service.query('BEGIN;');service.query(obs);other.query('BEGIN;');other.send(payment_sql(f));wait(service,other)
        service.query('COMMIT;');other.finish();other.query('COMMIT;')
        check(purchase(f)['revoked_at'] is not None,'C4D concurrent canonical refund-first prevents active late fulfillment')
        f=new_attempt();obs=observe_sql(f);service.query('BEGIN;');service.query(payment_sql(f));other.query('BEGIN;');other.send(obs);wait(service,other)
        service.query('COMMIT;');other.finish();other.query('COMMIT;')
        check(purchase(f)['revoked_at'] is not None,'C4D concurrent payment-first is suspended by canonical financial hold')
        f=new_attempt();job=str(uuid.uuid4());owner.query('INSERT INTO public.case_purchase_operations(id,attempt_id,action,reason,expected_revision) VALUES('+','.join(map(lit,[job,f['aid'],'refresh','Validate concurrent queue execution','fixture']))+');')
        service.query('BEGIN;');first=execute(service,call('claim_case_purchase_operation','acct_local',False,job));other.query('BEGIN;')
        check(execute(other,call('claim_case_purchase_operation','acct_local',False,job)) is None,'C4D overlapping SKIP LOCKED claims return one worker')
        service.query('COMMIT;');other.query('ROLLBACK;');execute(service,call('finish_case_purchase_operation',job,first['lease_token'],'done','{}',None))
        # Losing the current admin role mid-lease prevents observation and snapshot commit.
        f=new_attempt();job=str(uuid.uuid4());owner.query('INSERT INTO public.case_purchase_operations(id,attempt_id,actor_id,action,reason,expected_revision) VALUES('+','.join(map(lit,[job,f['aid'],ids[0],'refresh','Validate mid-operation revocation','fixture']))+');')
        first=execute(service,call('claim_case_purchase_operation','acct_local',False,job));owner.query('UPDATE public.user_roles SET role=\'editor\' WHERE user_id='+lit(ids[0])+';')
        v=int(service.query('SELECT public.claim_case_refund_observation();'));proof=dict(payment_intent_id=f['pi'],currency='usd',amount=1499,status='succeeded',charge_id=f['ch'])
        denied(service,call('apply_case_purchase_observation',f['aid'],'refund','re_revoked',json.dumps(proof),v,job,first['lease_token']))
        check(execute(service,call('finish_case_purchase_operation',job,first['lease_token'],'done',json.dumps({'complete':True}),None))['state']=='needs_review','C4D role change at commit cannot publish completed snapshot')
        check(owner.query('SELECT count(*) FROM public.case_purchase_observations WHERE operation_id='+lit(job)+" AND kind='snapshot';")=='0','C4D revoked operator cannot issue a favorable completion observation')
        owner.query('UPDATE public.user_roles SET role=\'admin\' WHERE user_id='+lit(ids[0])+';')
        # Stable review requests cannot change their actor/target, even via owner mistakes.
        denied(owner,'UPDATE public.case_purchase_operations SET actor_id='+lit(ids[2])+' WHERE id='+lit(job)+';')
        check(m.baseline_snapshot()==subscription_before,'C4D all operator processing preserves independent subscriptions')
    finally:
        for c in [owner,service,admin,editor,customer,anon,other,observer]:c.close()
