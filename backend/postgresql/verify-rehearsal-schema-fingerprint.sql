-- Read-only exact schema identity/definition fingerprint captured from live Neon production.
-- Source: project lively-paper-20200386 / production / neondb, PostgreSQL 18.7,
-- capture date 2026-12-01. Target: fbmn_rehearsal PG 18.7, before Auth bridge/OPS setup.
-- Fingerprints include named relations, columns/defaults, unique/check/FK
-- constraints, indexes, sequences, functions, view rules, triggers, RLS
-- policies, internal constraint-trigger state and standalone composite types.
-- Routine, schema, relation (including view) and custom-type owners are compared
-- by stable role name (not OID). Security-definer and default view access
-- cannot silently change ownership during pg_restore.
-- This detects count-preserving replacements and disabled FK enforcement.
-- Not a substitute for data hashes, privilege verification or final fresh snapshot.
-- Refresh baseline after any approved production schema change; NEVER silently accept drift.
BEGIN READ ONLY;
SET LOCAL statement_timeout='30s';
DO $fingerprint$
-- Keep PL/pgSQL variables distinct from all SQL relation/column aliases.
DECLARE v_schema_drift record; v_mismatch_count int := 0;
BEGIN
 IF current_database()<>'fbmn_rehearsal' OR current_user<>'postgres' OR
    current_setting('server_version_num')::int<>180007 THEN
   RAISE EXCEPTION 'Wrong rehearsal database, postgres role, or PostgreSQL version';
 END IF;
 -- Source has 1,004 enforced constraints. An unenforced constraint is never equivalent.
 IF EXISTS (SELECT 1 FROM pg_constraint k JOIN pg_namespace n ON n.oid=k.connamespace
   WHERE n.nspname IN ('fbmn_admin','fbmn_catalog','fbmn_catalog_private','fbmn_public','futurebook') AND NOT k.conenforced) THEN
   RAISE EXCEPTION 'Unexpected unenforced business constraint';
 END IF;
 FOR v_schema_drift IN

WITH ns AS (
 SELECT oid,nspname,nspowner FROM pg_namespace
 WHERE nspname IN ('fbmn_admin','fbmn_catalog','fbmn_catalog_private','fbmn_public','futurebook')
),
-- Only these six exact nested-versus-flat AND CHECK forms were observed
-- and matched by source and VPS hashes. No general expression rewriting.
reviewed_restored_checks(schema_name,table_name,constraint_name,source_ddl,restored_ddl) AS (
 VALUES
 ('fbmn_catalog','skus','skus_sku_cong_ty_check','CHECK ((((length(sku_cong_ty) >= 1) AND (length(sku_cong_ty) <= 80)) AND (sku_cong_ty = TRIM(BOTH FROM sku_cong_ty)) AND (sku_cong_ty !~ ''[[:cntrl:]]''::text)))','CHECK (((length(sku_cong_ty) >= 1) AND (length(sku_cong_ty) <= 80) AND (sku_cong_ty = TRIM(BOTH FROM sku_cong_ty)) AND (sku_cong_ty !~ ''[[:cntrl:]]''::text)))'),
 ('fbmn_catalog_private','ceo_gsc_oauth_grants','ceo_gsc_oauth_grants_ciphertext_check','CHECK ((((length(ciphertext) >= 40) AND (length(ciphertext) <= 15000)) AND ("left"(ciphertext, 3) = ''v1.''::text)))','CHECK (((length(ciphertext) >= 40) AND (length(ciphertext) <= 15000) AND ("left"(ciphertext, 3) = ''v1.''::text)))'),
 ('fbmn_catalog_private','contact_requests','contact_requests_interests_check','CHECK ((((cardinality(interests) >= 1) AND (cardinality(interests) <= 8)) AND (interests <@ ARRAY[''Tập vở học sinh''::text, ''Tập sinh viên''::text, ''Sổ tay / Notebook''::text, ''Giấy in / giấy văn phòng''::text, ''Giấy và tập vở khác''::text, ''Văn phòng phẩm''::text, ''Gia công theo yêu cầu''::text, ''Khác''::text]) AND (array_position(interests, NULL::text) IS NULL)))','CHECK (((cardinality(interests) >= 1) AND (cardinality(interests) <= 8) AND (interests <@ ARRAY[''Tập vở học sinh''::text, ''Tập sinh viên''::text, ''Sổ tay / Notebook''::text, ''Giấy in / giấy văn phòng''::text, ''Giấy và tập vở khác''::text, ''Văn phòng phẩm''::text, ''Gia công theo yêu cầu''::text, ''Khác''::text]) AND (array_position(interests, NULL::text) IS NULL)))'),
 ('fbmn_catalog_private','web_seo_settings','web_seo_settings_slug_check','CHECK ((((length(slug) >= 1) AND (length(slug) <= 100)) AND (slug ~ ''^[a-z0-9][a-z0-9-]*$''::text)))','CHECK (((length(slug) >= 1) AND (length(slug) <= 100) AND (slug ~ ''^[a-z0-9][a-z0-9-]*$''::text)))'),
 ('fbmn_catalog_private','website_catalogue_books','website_catalogue_books_title_check','CHECK ((((length(title) >= 1) AND (length(title) <= 120)) AND (title = btrim(title))))','CHECK (((length(title) >= 1) AND (length(title) <= 120) AND (title = btrim(title))))'),
 ('fbmn_catalog_private','website_catalogue_viewer_settings','website_catalogue_viewer_settings_flip_duration_ms_check','CHECK ((((flip_duration_ms >= 750) AND (flip_duration_ms <= 1500)) AND ((flip_duration_ms % 50) = 0)))','CHECK (((flip_duration_ms >= 750) AND (flip_duration_ms <= 1500) AND ((flip_duration_ms % 50) = 0)))')
), objects AS (
 SELECT n.nspname::text AS schema_name,'relation'::text AS kind,c.relname::text AS obj,
 jsonb_build_object('kind',c.relkind,'owner',pg_get_userbyid(c.relowner),'persistence',c.relpersistence,'rls',c.relrowsecurity,'force_rls',c.relforcerowsecurity,'partition',c.relispartition,'reloptions',c.reloptions,'view',CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid,false) END,'partition_key',CASE WHEN c.relkind='p' THEN pg_get_partkeydef(c.oid) END,'partition_bound',CASE WHEN c.relispartition THEN pg_get_expr(c.relpartbound,c.oid) END)::text AS def
 FROM pg_class c JOIN ns n ON n.oid=c.relnamespace
 WHERE c.relkind IN ('r','p','m','v','f','S','c')
 UNION ALL
 SELECT n.nspname,'schema',n.nspname,jsonb_build_object('owner',pg_get_userbyid(n.nspowner))::text FROM ns n
 UNION ALL
 SELECT n.nspname,'column',c.relname||'.'||lpad(a.attnum::text,4,'0')||'.'||a.attname,
 jsonb_build_object('type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull,'identity',a.attidentity,'generated',a.attgenerated,'default',pg_get_expr(ad.adbin,ad.adrelid),'collation',CASE WHEN a.attcollation<>0 THEN (SELECT nn.nspname||'.'||co.collname FROM pg_collation co JOIN pg_namespace nn ON nn.oid=co.collnamespace WHERE co.oid=a.attcollation) END,'inhcount',a.attinhcount,'islocal',a.attislocal,'dimensions',a.attndims,'storage',a.attstorage,'compression',a.attcompression)::text
 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN ns n ON n.oid=c.relnamespace
 LEFT JOIN pg_attrdef ad ON ad.adrelid=a.attrelid AND ad.adnum=a.attnum
 WHERE a.attnum>0 AND NOT a.attisdropped AND c.relkind IN ('r','p','m','v','f','c')
 UNION ALL
 SELECT n.nspname,'index',c.relname,
 jsonb_build_object('ddl',pg_get_indexdef(c.oid),'valid',i.indisvalid,'ready',i.indisready,'unique',i.indisunique,'primary',i.indisprimary,'nulls_not_distinct',i.indnullsnotdistinct,'clustered',i.indisclustered,'replident',i.indisreplident)::text
 FROM pg_class c JOIN ns n ON n.oid=c.relnamespace JOIN pg_index i ON i.indexrelid=c.oid
 WHERE c.relkind IN ('i','I')
 UNION ALL
 SELECT n.nspname,'constraint',coalesce(rel.relname,typ.typname,'schema')||'.'||k.conname||'.'||k.contype::text,
 jsonb_build_object('ddl',CASE WHEN k.contype='c' AND k.conenforced AND pg_get_constraintdef(k.oid,false) COLLATE "C"=rc.restored_ddl COLLATE "C" THEN rc.source_ddl ELSE pg_get_constraintdef(k.oid,false) END,'type',k.contype,'validated',k.convalidated,'deferrable',k.condeferrable,'deferred',k.condeferred,'noinherit',k.connoinherit)::text
 FROM pg_constraint k JOIN ns n ON n.oid=k.connamespace LEFT JOIN pg_class rel ON rel.oid=k.conrelid LEFT JOIN pg_type typ ON typ.oid=k.contypid
 LEFT JOIN reviewed_restored_checks rc ON rc.schema_name=n.nspname AND rc.table_name=rel.relname AND rc.constraint_name=k.conname
 UNION ALL
 SELECT n.nspname,'function',p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
 jsonb_build_object('ddl',pg_get_functiondef(p.oid),'owner',pg_get_userbyid(p.proowner),'kind',p.prokind,'security_definer',p.prosecdef,'volatility',p.provolatile,'parallel',p.proparallel)::text
 FROM pg_proc p JOIN ns n ON n.oid=p.pronamespace
 UNION ALL
 SELECT n.nspname,'sequence',c.relname,
 jsonb_build_object('type',format_type(s.seqtypid,NULL),'start',s.seqstart,'increment',s.seqincrement,'min',s.seqmin,'max',s.seqmax,'cache',s.seqcache,'cycle',s.seqcycle,'owned_by',(
   SELECT refns.nspname||'.'||refc.relname||'.'||att.attname
   FROM pg_depend dep JOIN pg_class refc ON refc.oid=dep.refobjid
   JOIN pg_namespace refns ON refns.oid=refc.relnamespace
   JOIN pg_attribute att ON att.attrelid=refc.oid AND att.attnum=dep.refobjsubid
   WHERE dep.objid=c.oid AND dep.classid='pg_class'::regclass AND dep.refclassid='pg_class'::regclass AND dep.deptype IN ('a','i') LIMIT 1))::text
 FROM pg_class c JOIN ns n ON n.oid=c.relnamespace JOIN pg_sequence s ON s.seqrelid=c.oid WHERE c.relkind='S'
 UNION ALL
 -- FK enforcement uses internally generated trigger names with OID suffixes.
 -- Fingerprint semantic identities instead, including enabled/disabled state.
 SELECT n.nspname,'constraint_trigger',
 concat_ws('::',c.relname,coalesce(k.conname,'<none>'),coalesce(nk.nspname||'.'||kc.relname,'<none>'),pf.proname,t.tgtype::text),
 jsonb_build_object('table',n.nspname||'.'||c.relname,'constraint',k.conname,'constraint_table',nk.nspname||'.'||kc.relname,'referenced_table',nr.nspname||'.'||rc.relname,'function',np.nspname||'.'||pf.proname,'type',t.tgtype,'enabled',t.tgenabled,'deferrable',t.tgdeferrable,'initially_deferred',t.tginitdeferred,'internal',t.tgisinternal,'when',pg_get_expr(t.tgqual,t.tgrelid),'args',encode(t.tgargs,'hex'),'columns',t.tgattr::text)::text
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN ns n ON n.oid=c.relnamespace
 LEFT JOIN pg_constraint k ON k.oid=t.tgconstraint
 LEFT JOIN pg_class kc ON kc.oid=k.conrelid LEFT JOIN pg_namespace nk ON nk.oid=kc.relnamespace
 LEFT JOIN pg_class rc ON rc.oid=k.confrelid LEFT JOIN pg_namespace nr ON nr.oid=rc.relnamespace
 JOIN pg_proc pf ON pf.oid=t.tgfoid JOIN pg_namespace np ON np.oid=pf.pronamespace
 WHERE t.tgisinternal
 UNION ALL
 SELECT n.nspname,'trigger',c.relname||'.'||t.tgname,
 jsonb_build_object('ddl',pg_get_triggerdef(t.oid,false),'enabled',t.tgenabled)::text
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN ns n ON n.oid=c.relnamespace
 WHERE NOT t.tgisinternal
 UNION ALL
 SELECT n.nspname,'rule',c.relname||'.'||rw.rulename,
 jsonb_build_object('ddl',pg_get_ruledef(rw.oid,false),'enabled',rw.ev_enabled)::text
 FROM pg_rewrite rw JOIN pg_class c ON c.oid=rw.ev_class JOIN ns n ON n.oid=c.relnamespace
 UNION ALL
 SELECT n.nspname,'policy',c.relname||'.'||pol.polname,
 jsonb_build_object('command',pol.polcmd,'permissive',pol.polpermissive,'qual',pg_get_expr(pol.polqual,pol.polrelid),'with_check',pg_get_expr(pol.polwithcheck,pol.polrelid),'roles',(SELECT array_agg(rol::regrole::text ORDER BY rol::regrole::text) FROM unnest(pol.polroles) rol))::text
 FROM pg_policy pol JOIN pg_class c ON c.oid=pol.polrelid JOIN ns n ON n.oid=c.relnamespace
 UNION ALL
 SELECT n.nspname,'custom_type',t.typname,
 jsonb_build_object('kind',t.typtype,'owner',pg_get_userbyid(t.typowner),'base',CASE WHEN t.typbasetype<>0 THEN format_type(t.typbasetype,t.typtypmod) END,'default',t.typdefault,'notnull',t.typnotnull,'enum_labels',(SELECT jsonb_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid=t.oid),'range_subtype',(SELECT format_type(r.rngsubtype,NULL) FROM pg_range r WHERE r.rngtypid=t.oid))::text
 FROM pg_type t JOIN ns n ON n.oid=t.typnamespace WHERE t.typtype IN ('e','d','r','m') OR (t.typtype='c' AND EXISTS (SELECT 1 FROM pg_class cc WHERE cc.oid=t.typrelid AND cc.relkind='c'))
), actual AS (
 SELECT schema_name,kind,count(*)::int AS object_count,md5(string_agg(obj|| E'\t'||def,E'\n' ORDER BY obj COLLATE "C",def COLLATE "C")) AS definition_md5
 FROM objects GROUP BY schema_name,kind
), expected(schema_name,kind,object_count,definition_md5) AS (
 VALUES
 ('fbmn_admin','column',32,'218809842fa2ffe0f80e33cfb00fd52c'),
 ('fbmn_admin','constraint',56,'fa554d4e3c93163989056ff6dee14ff9'),
 ('fbmn_admin','constraint_trigger',22,'c81c726ef0daf7c0006da1a0ce582f1d'),
 ('fbmn_admin','custom_type',1,'0db581f88c42da4a03eaf8ae391d7c18'),
 ('fbmn_admin','function',2,'625b662006165f35a2ee5c0484a64014'),
 ('fbmn_admin','index',12,'6e1f49d24bd54ee4b4dc4a1a55b91360'),
 ('fbmn_admin','relation',11,'dcccda0932cc080107ff2ff286e0476c'),
 ('fbmn_admin','schema',1,'fab843a7b1ac59eb1e678daadb0c3760'),
 ('fbmn_admin','sequence',3,'088d288e4a8b1b16cef0c3ffd1755516'),
 ('fbmn_catalog','column',70,'ddd1985cd7aef1dd3406d1fd5bb823d7'),
 ('fbmn_catalog','constraint',94,'46c89b916e9b0cefa005619b8c3dbe69'),
 ('fbmn_catalog','constraint_trigger',36,'7fd29d1f274d2fc1b8f45fb15ef8c5a1'),
 ('fbmn_catalog','function',1,'6793965a9f512466452f244f1f5ce1c3'),
 ('fbmn_catalog','index',22,'aed515aa59abca469f023c34895cc759'),
 ('fbmn_catalog','relation',12,'3342549e35d6a7c087bd80ba4f7e6ae5'),
 ('fbmn_catalog','schema',1,'c654a0a00edc6a61603a5c370e9f9cdb'),
 ('fbmn_catalog','sequence',3,'7fe5161c743ea7b201807aab7a779338'),
 ('fbmn_catalog_private','column',398,'80e933782912e1e8ea5010143644f486'),
 ('fbmn_catalog_private','constraint',597,'70d54f27f15db12e4a626e6ada5f3396'),
 ('fbmn_catalog_private','constraint_trigger',60,'9afdb7cf4167e2ea0bfa55dfd9310657'),
 ('fbmn_catalog_private','index',87,'eacb23d070ac0da7f28d53f7c71c8cf4'),
 ('fbmn_catalog_private','relation',60,'ecf28b5a6872666d90be67ae86c33b44'),
 ('fbmn_catalog_private','schema',1,'f358bacae5861ba0f226e3bb9a90281f'),
 ('fbmn_catalog_private','sequence',14,'b1f6c737b7155493d12bc886d1cf3d20'),
 ('fbmn_public','column',239,'7d21be1e01809b45d380f7a89ded7bfa'),
 ('fbmn_public','constraint',97,'69898a74ab605841bc4ea98fe1f20eb1'),
 ('fbmn_public','constraint_trigger',12,'2d2168ec190935749a8d92ed89ef8923'),
 ('fbmn_public','function',2,'33284c5210e2713261e0aba070709c90'),
 ('fbmn_public','index',15,'478c4d8dc14d021a944328c07ed82cea'),
 ('fbmn_public','relation',31,'e837aa92d92d3c53a131f86678945db1'),
 ('fbmn_public','rule',23,'a42f3beb2788d74872e071b1624efa29'),
 ('fbmn_public','schema',1,'ba41124123f8ce147f8541adffee9d7e'),
 ('futurebook','column',115,'b61514bb972993c52606cd8e96829eb1'),
 ('futurebook','constraint',160,'04d5264af2447cc168e64da4d1cea4be'),
 ('futurebook','constraint_trigger',62,'0f4b7443637c9ceb489bc861d33dc515'),
 ('futurebook','function',3,'db5d074c115a38d0e73de2327d9cebf8'),
 ('futurebook','index',35,'42b7407b1eb778c2d9ffad8d1c2ccf71'),
 ('futurebook','relation',13,'02c888b159d60c966d5dfa318526a2bf'),
 ('futurebook','schema',1,'1e4da3f73b97b58af1d90d6e589bf7e9')
)
SELECT coalesce(e.schema_name,a.schema_name) AS schema_name,
       coalesce(e.kind,a.kind) AS kind,
       e.object_count AS expected_count,a.object_count AS actual_count,
       e.definition_md5 AS expected_md5,a.definition_md5 AS actual_md5
FROM expected e FULL OUTER JOIN actual a USING (schema_name,kind)
WHERE e.object_count IS DISTINCT FROM a.object_count OR e.definition_md5 IS DISTINCT FROM a.definition_md5
 LOOP
   v_mismatch_count:=v_mismatch_count+1;
   RAISE NOTICE 'Schema drift %.%: expected count=% md5=%, actual count=% md5=%',
     v_schema_drift.schema_name,v_schema_drift.kind,v_schema_drift.expected_count,v_schema_drift.expected_md5,v_schema_drift.actual_count,v_schema_drift.actual_md5;
 END LOOP;
 IF v_mismatch_count>0 THEN
   RAISE EXCEPTION 'Rehearsal schema differs from exact Neon structural snapshot (% category mismatches)',v_mismatch_count;
 END IF;
 RAISE NOTICE 'Exact Neon schema fingerprint PASS (% manifest categories)',39;
END
$fingerprint$;
ROLLBACK;
