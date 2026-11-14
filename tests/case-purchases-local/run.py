"""Fresh, automatically cleaned, network-disabled PostgreSQL. No hosted clients/config/env reads.
Stock Supabase roles only; this runner creates no database roles.
"""
import ast
import hashlib
import importlib.util
import sys
import json
import os
from pathlib import Path
import queue
import re
import secrets
import shlex
import subprocess
import threading
import time
import uuid

sys.dont_write_bytecode=True

ROOT = Path(__file__).resolve().parents[2]
MIGRATION = ROOT/'supabase/migrations/20261027000000_case_purchases.sql'
TERMINAL_MIGRATION = ROOT/'supabase/migrations/20261028000000_case_checkout_terminal_reconciliation.sql'
IMAGE = 'public.ecr.aws/supabase/postgres:17.11.0.004'
SUFFIX = uuid.uuid4().hex[:16]
CONTAINER = 'cr-case-local-'+SUFFIX
VOLUME = CONTAINER+'-data'
DATABASE = 'cr_case_'+SUFFIX
PASSWORD = secrets.token_urlsafe(36)
DOCKER = ['/usr/local/bin/docker', '--host', 'unix:///Users/pamelajterrell/.orbstack/run/docker.sock']
COUNT = 0
RESULTS = []


def require(ok, label):
    if not ok: raise AssertionError('STOP: '+label)


def check(ok, label):
    global COUNT
    require(ok, label)
    COUNT += 1
    print(json.dumps({'check': COUNT, 'pass': label}), flush=True)


def docker(*args, data=None, timeout=60):
    result = subprocess.run([*DOCKER, *args],input=data,text=True,capture_output=True,timeout=timeout)
    if result.returncode:
        raise RuntimeError((result.stdout+result.stderr).replace(PASSWORD,'[synthetic password]'))
    return result.stdout.strip()


def command(stop_on_error=True):
    # Clear libpq environment, bypass .psqlrc, and force a literal Unix socket,
    # port, local database and built-in bootstrap principal. No connection URL.
    client=['env','-i',
            'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
            'PGPASSWORD='+PASSWORD,'psql','-X','-w','-qAt',
            '-h','/var/run/postgresql','-p','5432','-U','supabase_admin','-d',DATABASE,
            '-v','VERBOSITY=verbose','-v','ON_ERROR_STOP='+('1' if stop_on_error else '0')]
    # Merge inside the container, before Docker multiplexes stdout/stderr.
    # Otherwise a completion marker can overtake a server error diagnostic.
    return [*DOCKER,'exec','-i',CONTAINER,'sh','-c','exec '+shlex.join(client)+' 2>&1']


def sql(statement):
    result=subprocess.run(command(),input="SET statement_timeout='8s'; SET lock_timeout='3s';\n"+statement,
                          text=True,capture_output=True,timeout=20)
    require(result.returncode==0,(result.stdout+result.stderr).replace(PASSWORD,'[synthetic password]'))
    return result.stdout.strip()


def literal(value):
    if value is None:return 'NULL'
    if isinstance(value,bool):return 'true' if value else 'false'
    if isinstance(value,(int,float)):return str(value)
    return "'"+str(value).replace("'","''")+"'"


class Connection:
    def __init__(self, role):
        cmd=command(stop_on_error=False)
        self.proc=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,bufsize=1)
        self.lines=queue.Queue();self.pending=None
        def read():
            for line in self.proc.stdout:self.lines.put(line)
            self.lines.put(None)
        threading.Thread(target=read,daemon=True).start()
        self.query("SET statement_timeout='8s'; SET lock_timeout='5s'; SET idle_in_transaction_session_timeout='15s'; SET ROLE "+role+';')
        self.pid=int(self.query('SELECT pg_backend_pid();'))
    def send(self,statement):
        require(self.pending is None,'already pending')
        self.pending='done_'+uuid.uuid4().hex
        self.proc.stdin.write(statement+'\n\\echo '+self.pending+'\n');self.proc.stdin.flush()
    def finish(self,state=None,constraint=None):
        rows=[];deadline=time.monotonic()+12
        while True:
            line=self.lines.get(timeout=max(.01,deadline-time.monotonic()))
            require(line is not None,'connection exited')
            if line.strip()==self.pending:break
            rows.append(line)
            require(time.monotonic()<deadline,'client timeout')
        self.pending=None;output=''.join(rows).strip()
        errors=re.findall(r'(?:ERROR|FATAL):\s+([0-9A-Z]{5}):',output)
        require(errors==([state] if state else []),'SQL diagnostics '+output)
        if constraint:require('CONSTRAINT NAME:  '+constraint in output,'wrong constraint '+output)
        if state:
            print(json.dumps({'expected_sqlstate':state,'constraint':constraint,'diagnostic':output}),flush=True)
        return output
    def query(self,statement,state=None,constraint=None):
        self.send(statement);return self.finish(state,constraint)
    def close(self):
        if self.proc.poll() is None:
            self.proc.stdin.write('\\q\n');self.proc.stdin.flush()
        self.proc.wait(timeout=12)


def bootstrap():
    # Recreate only the minimal supplied baseline, not a production schema dump.
    roles=json.loads(sql("SELECT jsonb_agg(rolname ORDER BY rolname) FROM pg_roles WHERE rolname IN ('postgres','supabase_admin','supabase_auth_admin','anon','authenticated','service_role');"))
    require(set(roles)=={'postgres','supabase_admin','supabase_auth_admin','anon','authenticated','service_role'},'stock Supabase roles unavailable; no role creation authorized')
    print(json.dumps({'preexisting_stock_roles':roles}),flush=True)
    # This freshly created database alone belongs to the stock migration role.
    # public is owned by pg_database_owner; no schema/runtime grants are added.
    sql('ALTER DATABASE '+DATABASE+' OWNER TO postgres;')
    sql((ROOT/'tests/case-purchases-local/baseline.sql').read_text())
    sql('SET ROLE postgres;\n'+(ROOT/'supabase/migrations/20260830000000_create_checkout_attempts.sql').read_text())
    sql('SET ROLE postgres;\n'+(ROOT/'supabase/migrations/20261026000000_public_case_document_catalog.sql').read_text())


def document_snapshot():
    return sql("SELECT jsonb_build_object('definition',pg_get_viewdef('public.public_case_document_catalog'::regclass),'acl',(SELECT relacl FROM pg_class WHERE oid='public.public_case_document_catalog'::regclass),'rows',(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM public.public_case_document_catalog d));")


def baseline_snapshot():
    return sql("SELECT jsonb_build_object('tables',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.oid) FROM pg_class c WHERE c.oid IN ('public.subscriptions'::regclass,'public.checkout_attempts'::regclass)),'columns',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.attrelid,a.attnum) FROM pg_attribute a WHERE a.attrelid IN ('public.subscriptions'::regclass,'public.checkout_attempts'::regclass)),'constraints',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.oid) FROM pg_constraint c WHERE c.conrelid IN ('public.subscriptions'::regclass,'public.checkout_attempts'::regclass)),'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) FROM pg_policy p WHERE p.polrelid IN ('public.subscriptions'::regclass,'public.checkout_attempts'::regclass)),'rows',(SELECT jsonb_agg(to_jsonb(s) ORDER BY s.user_id) FROM public.subscriptions s));")


def public_catalog_snapshot():
    # Includes ACLs, function bodies/owners, guards, indexes and policy metadata.
    queries={
        'relations':"SELECT jsonb_agg(to_jsonb(c) ORDER BY c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'",
        'functions':"SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'",
        'constraints':"SELECT jsonb_agg(to_jsonb(c) ORDER BY c.oid) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public'",
    }
    for label,table,key in [('columns','pg_attribute','attrelid'),('triggers','pg_trigger','tgrelid'),
                            ('policies','pg_policy','polrelid'),('indexes','pg_index','indrelid'),('defaults','pg_attrdef','adrelid')]:
        queries[label]="SELECT jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text) FROM "+table+" x JOIN pg_class c ON c.oid=x."+key+" JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'"
    return {name:sql(query+';') for name,query in queries.items()}


def main():
    branch=subprocess.check_output(['git','branch','--show-current'],cwd=ROOT,text=True).strip()
    require(branch=='feature/case-purchases-phase-ab','wrong working branch')
    require(not (ROOT/'supabase/migrations/20261025000000_case_purchases.sql').exists(),'obsolete purchase migration must remain disabled')
    require(hashlib.sha256((ROOT/'supabase/migrations/20261026000000_public_case_document_catalog.sql').read_bytes()).hexdigest()=='8019603ff0cf7bc85bf53159cdd80564aea7eca992e62dbcd1f124bd18b47b71','deployed document catalog changed')
    history=subprocess.check_output(['git','ls-tree','-r','--name-only','HEAD','supabase/migrations'],cwd=ROOT,text=True).splitlines()
    original={p:hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in history}
    for p in history:require((ROOT/p).read_bytes()==subprocess.check_output(['git','show','086bae6:'+p],cwd=ROOT),'historical migration changed')
    print(json.dumps({'safety_gate':'planned_local_only','host':'Unix socket /var/run/postgresql INSIDE '+CONTAINER,
       'port':5432,'database':DATABASE,'container':CONTAINER,'volume':VOLUME,'network':'none','published_ports':[],
       'image':IMAGE,'credentials':'generated synthetic only','internal_generated_gateway_connection_urls':'--gateway' in sys.argv,'host_mounts':False,'supabase_cli':False}),flush=True)
    image=json.loads(docker('image','inspect',IMAGE))[0]
    for kind,name in [('container',CONTAINER),('volume',VOLUME)]:
        exists=subprocess.run([*DOCKER,kind,'inspect',name],capture_output=True).returncode==0
        require(not exists,'resource already exists')
    docker('volume','create','--label','cr.phase-ab='+SUFFIX,VOLUME)
    docker('run','--pull','never','-d','--name',CONTAINER,'--label','cr.phase-ab='+SUFFIX,'--network','none',
           '--mount','type=volume,source='+VOLUME+',target=/var/lib/postgresql/data',
           '-e','POSTGRES_PASSWORD='+PASSWORD,'-e','POSTGRES_DB='+DATABASE,
           image['Id'],'postgres','-D','/etc/postgresql','-c',"listen_addresses=127.0.0.1" if '--gateway' in sys.argv else "listen_addresses=")
    actual=json.loads(docker('inspect',CONTAINER))[0]
    require(actual['HostConfig']['NetworkMode']=='none' and not actual['HostConfig'].get('PortBindings'),'unsafe networking')
    require(all(m['Type']=='volume' and m['Name']==VOLUME for m in actual['Mounts']),'unexpected mount')
    print(json.dumps({'safety_gate':'verified_isolated_container','image_id':image['Id'],'container':CONTAINER}),flush=True)
    deadline=time.monotonic()+50
    while True:
        # The provider entrypoint briefly starts a temporary bootstrap server.
        # Wait until it has exec'd the final postgres process before connecting.
        final_command=docker('exec',CONTAINER,'cat','/proc/1/cmdline').split('\0')[0]
        final_process=Path(final_command).name=='postgres'
        ready=subprocess.run(command(),input='SELECT 1;',text=True,capture_output=True,timeout=4)
        if final_process and ready.returncode==0:break
        require(time.monotonic()<deadline,'local database unavailable: '+ready.stderr.replace(PASSWORD,'[synthetic password]'))
        time.sleep(.25)
    print(json.dumps({'server_version':sql('SHOW server_version;')}),flush=True)
    if '--gateway' in sys.argv:
        import gateway
        gateway.prepare(sys.modules[__name__])
    bootstrap()
    document_before=document_snapshot()
    before=baseline_snapshot()
    body=MIGRATION.read_text().strip()
    require(body.endswith('COMMIT;') and '\nBEGIN;\n' in body,'migration framing')
    rollback_body=body.replace('\nBEGIN;\n','\n',1)[:-len('COMMIT;')]
    catalog=public_catalog_snapshot()
    sql('SET ROLE postgres; BEGIN;\n'+rollback_body+'\nROLLBACK;')
    check(public_catalog_snapshot()==catalog,'DDL rollback restores relations, functions, ACLs, constraints, triggers, columns, indexes and policies')
    sql('SET ROLE postgres;\n'+body)
    # Exercise additive compatibility over existing rows, not only empty tables.
    upgrade_user=str(uuid.uuid4());upgrade_case=str(uuid.uuid4());upgrade_attempt=str(uuid.uuid4())
    sql('INSERT INTO auth.users(id) VALUES('+literal(upgrade_user)+'); SET ROLE postgres; INSERT INTO public.cases(id) VALUES('+literal(upgrade_case)+'); INSERT INTO public.case_checkout_attempts(id,user_id,case_id,livemode) VALUES('+','.join(map(literal,[upgrade_attempt,upgrade_user,upgrade_case,False]))+');')
    upgrade_rows=sql('SELECT to_jsonb(a) FROM public.case_checkout_attempts a WHERE id='+literal(upgrade_attempt)+';')
    installed=public_catalog_snapshot()
    terminal=TERMINAL_MIGRATION.read_text().strip()
    require(terminal.endswith('COMMIT;') and '\nBEGIN;\n' in terminal,'terminal migration framing')
    sql('SET ROLE postgres; BEGIN;\n'+terminal.replace('\nBEGIN;\n','\n',1)[:-len('COMMIT;')]+'\nROLLBACK;')
    check(public_catalog_snapshot()==installed,'additive terminal migration rolls back over installed purchase schema')
    sql('SET ROLE postgres;\n'+terminal)
    check(sql('SELECT to_jsonb(a) FROM public.case_checkout_attempts a WHERE id='+literal(upgrade_attempt)+';')==upgrade_rows,'additive migration preserves existing attempt identity and state')
    sql('SET ROLE postgres; DELETE FROM public.case_checkout_attempts WHERE id='+literal(upgrade_attempt)+'; DELETE FROM public.cases WHERE id='+literal(upgrade_case)+'; RESET ROLE; DELETE FROM auth.users WHERE id='+literal(upgrade_user)+';')
    check(baseline_snapshot()==before,'subscription/checkout schema, policies, privileges and rows unchanged')
    run_tests(before)
    # Apply C4D after the unchanged legacy restoration scenarios: direct service
    # restoration is intentionally removed by this additive migration.
    operations=(ROOT/'supabase/migrations/20261029000000_case_purchase_operations.sql').read_text().strip()
    installed=public_catalog_snapshot()
    sql('SET ROLE postgres; BEGIN;\n'+operations.replace('\nBEGIN;\n','\n',1)[:-len('COMMIT;')]+'\nROLLBACK;')
    check(public_catalog_snapshot()==installed,'C4D additive migration rolls back over populated purchase schema')
    sql('SET ROLE postgres;\n'+operations)
    path=ROOT/'tests/case-purchases-local/operations.py'
    spec=importlib.util.spec_from_file_location('operations_scenarios',path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);module.run(sys.modules[__name__])
    if '--gateway' in sys.argv:
        gateway.run(sys.modules[__name__])
    check(document_snapshot()==document_before,'deployed document catalog definition, grants, masking and synthetic data unchanged')
    check(all(hashlib.sha256((ROOT/p).read_bytes()).hexdigest()==h for p,h in original.items()),'historical migrations byte-for-byte unchanged')
    print(json.dumps({'result':'passed','checks':COUNT,'container':CONTAINER,'volume':VOLUME,'database':DATABASE,
                      'migration_sha256':hashlib.sha256(MIGRATION.read_bytes()).hexdigest()}),flush=True)


def run_tests(before):
    path=ROOT/'tests/case-purchases-local/scenarios.py'
    spec=importlib.util.spec_from_file_location('case_purchase_scenarios',path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    module.run(sys.modules[__name__],before)


if __name__=='__main__':
    ast.parse(Path(__file__).read_text())
    try:
        main()
    finally:
        # Only remove the random resources this run owns, including after failure.
        for kind,name in [('container',n) for n in (getattr(sys.modules.get('gateway'),'CHILDREN',[]))]+[('container',CONTAINER),('volume',VOLUME)]:
            result=subprocess.run([*DOCKER,kind,'inspect',name],capture_output=True,text=True)
            if result.returncode==0:
                value=json.loads(result.stdout)[0]
                labels=value.get('Config',{}).get('Labels',{}) if kind=='container' else value.get('Labels',{})
                require((labels or {}).get('cr.phase-ab')==SUFFIX,'refuse cleanup of unowned resource')
                docker(kind,'rm',*(['-f'] if kind=='container' else []),name)
        print(json.dumps({'local_cleanup':'complete'}),flush=True)
