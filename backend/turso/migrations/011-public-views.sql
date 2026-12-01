-- DB02 public views: explicit SQLite read-only equivalents for all 23 Neon fbmn_public views.
-- Restricted read-side surface ONLY; do not expose base tables or private price/audit columns.
-- Import/DDL timestamps are canonical 6-digit UTC TEXT; preserve PostgreSQL microseconds.
-- SQLite's 'now' clock has millisecond resolution. Inclusive publish/start/approval
-- gates compare <= the current millisecond floor; withdraw/end gates compare >=
-- the next millisecond ceiling to fail closed (possible <1ms early hide/delay).
-- Do not reintroduce floating-point date conversions in UTC time gates.
-- PG array projections now return JSON TEXT, and numeric(3,2) remains decimal TEXT; DTO adapters must normalize.
CREATE VIEW fbmn_public__v_articles AS
SELECT slug,title,summary,paragraphs,published_at FROM fbmn_public__articles t WHERE t.verified_at IS NOT NULL AND t.approved_at IS NOT NULL AND (t.published_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (t.withdrawn_at IS NULL OR (t.withdrawn_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')));

CREATE VIEW fbmn_public__v_categories AS
SELECT id,slug,name,product_group,sort_order FROM fbmn_public__categories t WHERE t.verified_at IS NOT NULL AND t.approved_at IS NOT NULL AND (t.published_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (t.withdrawn_at IS NULL OR (t.withdrawn_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')));

CREATE VIEW fbmn_public__v_company AS
SELECT legal_name,address,phone,email,hours FROM fbmn_public__company t WHERE t.verified_at IS NOT NULL AND t.approved_at IS NOT NULL AND (t.published_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (t.withdrawn_at IS NULL OR (t.withdrawn_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')));

CREATE VIEW fbmn_public__v_dealer_information AS
SELECT title,paragraphs,contact_instructions FROM fbmn_public__dealer_information t WHERE t.verified_at IS NOT NULL AND t.approved_at IS NOT NULL AND (t.published_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (t.withdrawn_at IS NULL OR (t.withdrawn_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')));

CREATE VIEW fbmn_public__v_promotions AS
SELECT t.slug,t.title,t.summary,t.detail,t.ends_at FROM fbmn_public__promotions t
WHERE t.verified_at IS NOT NULL AND t.approved_at IS NOT NULL AND (t.published_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (t.withdrawn_at IS NULL OR (t.withdrawn_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z'))) AND (t.starts_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (t.ends_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z'));

CREATE VIEW fbmn_public__v_products AS
SELECT p.id,p.category_id,p.slug,p.name,p.description,p.public_price_mode
FROM fbmn_public__products p JOIN fbmn_public__v_categories c ON c.id=p.category_id WHERE p.verified_at IS NOT NULL AND p.approved_at IS NOT NULL AND (p.published_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (p.withdrawn_at IS NULL OR (p.withdrawn_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')));

CREATE VIEW fbmn_public__v_variants AS
SELECT v.id,v.product_id,v.sku,v.name,v.paper_size,v.page_count,v.paper_weight_gsm,v.binding,v.cover_finish,
 v.sale_unit,v.units_per_pack,v.units_per_carton,
 CASE WHEN p.public_price_mode='retail' AND v.retail_price_verified_at IS NOT NULL
 AND v.retail_price_approved_at IS NOT NULL AND (v.retail_price_approved_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'))
 AND date(v.retail_price_valid_from)<=date('now')
 AND (v.retail_price_valid_until IS NULL OR date(v.retail_price_valid_until)>=date('now'))
 THEN v.retail_price_vnd ELSE NULL END AS retail_price_vnd
FROM fbmn_public__variants v JOIN fbmn_public__v_products p ON p.id=v.product_id
WHERE v.verified_at IS NOT NULL AND v.approved_at IS NOT NULL AND (v.published_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (v.withdrawn_at IS NULL OR (v.withdrawn_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')));

CREATE VIEW fbmn_public__v_media AS
SELECT m.product_id,m.r2_key,m.alt,m.position FROM fbmn_public__media m
JOIN fbmn_public__v_products p ON p.id=m.product_id WHERE m.verified_at IS NOT NULL AND m.approved_at IS NOT NULL AND (m.published_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (m.withdrawn_at IS NULL OR (m.withdrawn_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')));

CREATE VIEW fbmn_public__v_p5_visible_skus AS
SELECT s.sku_cong_ty,
 COALESCE(NULLIF(trim(s.ten_san_pham),''),NULLIF(trim(s.ten_goc_xnt),''),NULLIF(trim(s.ten_goc_bang_gia),''),s.sku_cong_ty) AS name,
 s.paper_size,s.product_spec,s.category_id,c.category_label,s.family_id,f.family_label
FROM fbmn_catalog__publications p
JOIN fbmn_catalog__skus s ON s.sku_cong_ty=p.sku_cong_ty
LEFT JOIN fbmn_catalog__categories c ON c.id=s.category_id
LEFT JOIN fbmn_catalog__families f ON f.id=s.family_id
WHERE p.channel_code='public_web' AND p.state='published' AND p.published_at IS NOT NULL;

CREATE VIEW fbmn_public__v_p5_visible_media AS
SELECT m.sku_cong_ty,m.asset_id AS asset_id,m.media_role,m.sort_order
FROM fbmn_catalog__sku_media m JOIN fbmn_catalog__media_assets a ON a.id=m.asset_id
JOIN fbmn_catalog__publications p ON p.sku_cong_ty=m.sku_cong_ty
WHERE p.channel_code='public_web' AND p.state='published' AND p.published_at IS NOT NULL
AND a.mime_type='image/webp' AND a.r2_key IS NOT NULL
AND NOT EXISTS(SELECT 1 FROM fbmn_catalog__media_cleanup_jobs j WHERE j.asset_id=a.id);

CREATE VIEW fbmn_public__v_p5_image_assets AS
SELECT a.id AS asset_id,a.r2_key FROM fbmn_catalog__media_assets a
WHERE a.mime_type='image/webp' AND a.r2_key IS NOT NULL
AND NOT EXISTS(SELECT 1 FROM fbmn_catalog__media_cleanup_jobs j WHERE j.asset_id=a.id)
AND EXISTS(SELECT 1 FROM fbmn_catalog__sku_media m JOIN fbmn_catalog__publications p ON p.sku_cong_ty=m.sku_cong_ty
 WHERE m.asset_id=a.id AND p.channel_code='public_web' AND p.state='published' AND p.published_at IS NOT NULL);

CREATE VIEW fbmn_public__v_catalogue_ready_books AS
SELECT b.id,b.title,b.edition,b.updated_at FROM fbmn_catalog_private__website_catalogue_books b
WHERE b.state='ready' AND (EXISTS(SELECT 1 FROM fbmn_catalog_private__website_catalogue_assets a WHERE a.book_id=b.id AND a.kind='page')
OR EXISTS(SELECT 1 FROM fbmn_catalog_private__website_catalogue_pdfs p WHERE p.book_id=b.id AND p.visible=1));

CREATE VIEW fbmn_public__v_catalogue_ready_assets AS
SELECT a.id,a.book_id,a.kind,a.sort_order,a.r2_key,a.byte_size,a.width,a.height
FROM fbmn_catalog_private__website_catalogue_assets a JOIN fbmn_public__v_catalogue_ready_books b ON b.id=a.book_id;

CREATE VIEW fbmn_public__v_catalogue_ready_pdfs AS
SELECT p.book_id,p.r2_key,p.byte_size,p.mime_type,p.download_enabled
FROM fbmn_catalog_private__website_catalogue_pdfs p JOIN fbmn_public__v_catalogue_ready_books b ON b.id=p.book_id
WHERE p.visible=1 AND p.mime_type='application/pdf';

CREATE VIEW fbmn_public__v_catalogue_viewer_settings AS
SELECT flip_duration_ms,sound_enabled,shadow_opacity,sound_volume
FROM fbmn_catalog_private__website_catalogue_viewer_settings WHERE singleton=1;

CREATE VIEW fbmn_public__v_web_app_download_settings AS
SELECT popup_enabled,button_enabled,first_delay_ms,cooldown_minutes,title,message,ios_url,android_url,revision
FROM fbmn_catalog_private__web_app_download_settings WHERE singleton=1;

CREATE VIEW fbmn_public__v_web_category_display AS
SELECT d.category_id,d.mode FROM fbmn_catalog_private__web_category_display d
WHERE d.mode='sku' AND EXISTS(SELECT 1 FROM fbmn_public__v_p5_visible_skus s
WHERE d.category_id='p5-'||COALESCE(s.category_id,'uncategorized'));

CREATE VIEW fbmn_public__v_web_home_layout AS
SELECT l.category_ids,
(SELECT COALESCE(json_group_array(x.sku),'[]') FROM
 (SELECT pin.value AS sku FROM json_each(l.featured_skus) pin
 JOIN fbmn_catalog__publications p ON p.sku_cong_ty=pin.value
 WHERE p.channel_code='public_web' AND p.state='published' AND p.published_at IS NOT NULL
 ORDER BY CAST(pin.key AS INTEGER)) x) AS featured_skus,
 l.category_limit,l.product_limit,l.section_order,l.revision
FROM fbmn_catalog_private__web_home_layout l WHERE l.singleton=1;

CREATE VIEW fbmn_public__v_web_seo_settings AS
SELECT kind,slug,mode,CASE WHEN mode='custom' THEN seo_title ELSE '' END AS title,
 CASE WHEN mode='custom' THEN meta_description ELSE '' END AS description,
 CASE WHEN mode='custom' AND kind='product' THEN og_image_path ELSE NULL END AS image
FROM fbmn_catalog_private__web_seo_settings WHERE mode IN ('auto','custom','noindex');

CREATE VIEW fbmn_public__v_cms_web_entries AS
SELECT c.id,c.kind,c.slug,c.title,c.summary,c.paragraphs,c.cta_url,
 json_extract(c.placements,'$.public_web') AS slot,c.sort_order,c.published_at,c.starts_at,c.ends_at,
 c.popup_delay_seconds,c.popup_cooldown_minutes,c.popup_max_per_session,
 EXISTS(SELECT 1 FROM fbmn_catalog_private__cms_entry_media m
 WHERE m.entry_id=c.id AND m.channel='public_web' AND m.device='desktop' AND m.mime_type='image/webp') AS has_desktop,EXISTS(SELECT 1 FROM fbmn_catalog_private__cms_entry_media m
 WHERE m.entry_id=c.id AND m.channel='public_web' AND m.device='mobile' AND m.mime_type='image/webp') AS has_mobile
FROM fbmn_catalog_private__cms_entries c WHERE c.status='published'
AND EXISTS(SELECT 1 FROM json_each(c.channel_targets) WHERE value='public_web' AND type='text')
AND c.source_ref<>'' AND c.verified_at IS NOT NULL AND c.approved_at IS NOT NULL
AND (c.verified_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')) AND (c.approved_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'))
AND c.published_at IS NOT NULL AND (c.published_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z'))
AND (c.starts_at IS NULL OR (c.starts_at <= (strftime('%Y-%m-%dT%H:%M:%f','now') || '000Z')))
AND (c.ends_at IS NULL OR (c.ends_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')))
AND (c.withdrawn_at IS NULL OR (c.withdrawn_at >= (strftime('%Y-%m-%dT%H:%M:%f','now','+0.001 seconds') || '000Z')))
AND json_valid(c.placements) AND json_type(c.placements)='object'
AND (CASE c.kind WHEN 'banner' THEN json_extract(c.placements,'$.public_web') IN ('home.hero','home.after_products','category.header')
 WHEN 'popup' THEN json_extract(c.placements,'$.public_web') IN ('home.entry','category.entry','all.entry')
 WHEN 'article' THEN json_extract(c.placements,'$.public_web') IN ('news.list','home.news_featured')
 WHEN 'promotion' THEN json_extract(c.placements,'$.public_web') IN ('promotions.list','home.promotion_featured')
 ELSE 0 END)
AND (c.kind NOT IN ('banner','popup') OR (EXISTS(SELECT 1 FROM fbmn_catalog_private__cms_entry_media m
 WHERE m.entry_id=c.id AND m.channel='public_web' AND m.device='desktop' AND m.mime_type='image/webp') AND EXISTS(SELECT 1 FROM fbmn_catalog_private__cms_entry_media m
 WHERE m.entry_id=c.id AND m.channel='public_web' AND m.device='mobile' AND m.mime_type='image/webp')))
AND (c.kind<>'promotion' OR c.ends_at IS NOT NULL);

CREATE VIEW fbmn_public__v_cms_web_images AS
SELECT m.entry_id AS id,m.device,m.r2_key FROM fbmn_catalog_private__cms_entry_media m
JOIN fbmn_public__v_cms_web_entries e ON e.id=m.entry_id
WHERE m.channel='public_web' AND m.device IN ('desktop','mobile') AND m.mime_type='image/webp'
AND length(m.r2_key)=94+length(m.device) AND substr(m.r2_key,1,4)='cms/'
AND substr(m.r2_key,5,36) NOT GLOB '*[^0-9a-f-]*'
AND substr(m.r2_key,41,12)='/public_web/'
AND substr(m.r2_key,53,length(m.device))=m.device
AND substr(m.r2_key,53+length(m.device),1)='/'
AND substr(m.r2_key,54+length(m.device),36) NOT GLOB '*[^0-9a-f-]*'
AND substr(m.r2_key,90+length(m.device),5)='.webp';

CREATE VIEW fbmn_public__v_cms_web_banner_slides AS
SELECT e.id,1 AS slide_no,
 COALESCE((SELECT CAST(j.key AS INTEGER)+1 FROM json_each(s.slide_order) j WHERE j.value=1 ORDER BY CAST(j.key AS INTEGER) LIMIT 1),1) AS ordinal,
 COALESCE(s.enabled,1) AS enabled,COALESCE(s.autoplay,1) AS autoplay,
 COALESCE(s.effect,'fade-slide') AS effect,COALESCE(s.interval_ms,7000) AS interval_ms,
 COALESCE(s.duration_ms,480) AS duration_ms FROM fbmn_public__v_cms_web_entries e
 LEFT JOIN fbmn_catalog_private__cms_banner_settings s ON s.entry_id=e.id
WHERE e.kind='banner' AND e.slot='home.hero'
UNION ALL
SELECT e.id,m.slide_no,
 COALESCE((SELECT CAST(j.key AS INTEGER)+1 FROM json_each(s.slide_order) j WHERE j.value=m.slide_no ORDER BY CAST(j.key AS INTEGER) LIMIT 1),m.slide_no) AS ordinal,
 COALESCE(s.enabled,1) AS enabled,COALESCE(s.autoplay,1) AS autoplay,
 COALESCE(s.effect,'fade-slide') AS effect,COALESCE(s.interval_ms,7000) AS interval_ms,
 COALESCE(s.duration_ms,480) AS duration_ms
FROM fbmn_public__v_cms_web_entries e
JOIN fbmn_catalog_private__cms_banner_slide_media m ON m.entry_id=e.id AND m.device='desktop'
JOIN fbmn_catalog_private__cms_banner_slide_media mobile ON mobile.entry_id=m.entry_id AND mobile.slide_no=m.slide_no AND mobile.device='mobile'
LEFT JOIN fbmn_catalog_private__cms_banner_settings s ON s.entry_id=e.id
WHERE e.kind='banner' AND e.slot='home.hero';

CREATE VIEW fbmn_public__v_cms_web_banner_slide_images AS
SELECT m.entry_id AS id,m.slide_no,m.device,m.r2_key
FROM fbmn_catalog_private__cms_banner_slide_media m
JOIN fbmn_public__v_cms_web_banner_slides s ON s.id=m.entry_id AND s.slide_no=m.slide_no
WHERE m.device IN ('desktop','mobile') AND length(m.r2_key)=94+length(m.device) AND substr(m.r2_key,1,4)='cms/'
AND substr(m.r2_key,5,36) NOT GLOB '*[^0-9a-f-]*'
AND substr(m.r2_key,41,12)='/public_web/'
AND substr(m.r2_key,53,length(m.device))=m.device
AND substr(m.r2_key,53+length(m.device),1)='/'
AND substr(m.r2_key,54+length(m.device),36) NOT GLOB '*[^0-9a-f-]*'
AND substr(m.r2_key,90+length(m.device),5)='.webp';
