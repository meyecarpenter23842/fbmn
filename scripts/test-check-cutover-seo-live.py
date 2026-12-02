"""Offline regression tests for the read-only cutover SEO smoke."""
import contextlib
import importlib.util
import io
import pathlib
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "cutover_seo_smoke", pathlib.Path(__file__).with_name("check-cutover-seo-live.py")
)
smoke = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(smoke)


def policy(slug, mode, **fields):
    return {"kind": "product", "slug": slug, "mode": mode, **fields}


class SelectionTests(unittest.TestCase):
    def run_probe(self, aliases, policies, fallback=(), second_source=None):
        pages = []
        redirects = []
        product_reads = []
        first = {("product", p["slug"]): p for p in policies}
        second = first if second_source is None else {
            ("product", p["slug"]): p for p in second_source
        }

        def products(query, label, allow_missing=False):
            product_reads.append(query)
            if query.startswith("slug="):
                alias = query.split("=", 1)[1]
                return [{"slug": aliases[alias]}] if alias in aliases else []
            return [{"slug": slug} for slug in fallback]

        def request(url, label, expected=(200,), accept="application/json"):
            if url == smoke.API + "/v1/public/seo?contentSource=invalid":
                return 400, {}, b'{"error":{"code":"invalid_query"}}'
            alias = url.rsplit("/", 1)[-1]
            if alias not in aliases or aliases[alias] == alias:
                self.fail("unexpected redirect request")
            redirects.append(alias)
            return 308, {"Location": smoke.WEB + "/san-pham/" + aliases[alias]}, b""

        def page(slug, label, maps):
            pages.append(slug)

        with contextlib.redirect_stdout(io.StringIO()) as output, \
             patch.object(smoke, "seo", side_effect=[first, second]), \
             patch.object(smoke, "products", side_effect=products), \
             patch.object(smoke, "request", side_effect=request), \
             patch.object(smoke, "canonical_product", side_effect=page):
            smoke.main()
        return pages, redirects, product_reads, output.getvalue()

    def test_canonical_sku_urls_do_not_require_redirect(self):
        a, b = smoke.CUTOVER_ALIASES
        pages, redirects, reads, output = self.run_probe({a: a, b: b}, [])
        self.assertEqual(pages, [a, b])
        self.assertEqual(redirects, [])
        self.assertIn("direct=2 redirected=0 canonical_pages=2", output)
        self.assertIn("noindex_checked=0 custom_checked=0", output)
        self.assertNotIn("limit=20", reads)

    def test_distinct_alias_requires_permanent_redirect(self):
        a, b = smoke.CUTOVER_ALIASES
        pages, redirects, _, output = self.run_probe({a: "real-product", b: b}, [])
        self.assertEqual(pages, ["real-product", b])
        self.assertEqual(redirects, [a])
        self.assertIn("direct=1 redirected=1", output)

    def test_existing_overrides_checked_even_if_two_affected_pages_already_pass(self):
        a, b = smoke.CUTOVER_ALIASES
        records = [
            policy("no-index-item", "noindex"),
            policy("aaa-image-only", "custom",
                   image="/api/catalogue-image/12345678-1234-1234-1234-123456789abc"),
            policy("zzz-custom-title", "custom", title="Approved title"),
        ]
        pages, _, reads, output = self.run_probe({a: a, b: b}, records)
        self.assertEqual(pages, [a, b, "no-index-item", "zzz-custom-title", "aaa-image-only"])
        self.assertNotIn("limit=20", reads)
        self.assertIn("noindex_checked=1 custom_checked=1 image_checked=1", output)

    def test_retired_aliases_prioritize_policies_before_fallback(self):
        records = [policy("configured-product", "noindex")]
        pages, redirects, reads, output = self.run_probe(
            {}, records, fallback=["configured-product", "ordinary-product"]
        )
        self.assertEqual(pages, ["configured-product", "ordinary-product"])
        self.assertEqual(redirects, [])
        self.assertIn("limit=20", reads)
        self.assertIn("aliases_rechecked=0", output)
        self.assertIn("noindex_checked=1 custom_checked=0", output)

    def test_differing_product_policies_fail_closed(self):
        with self.assertRaisesRegex(smoke.CheckError, "policy drift"):
            self.run_probe({}, [policy("configured-product", "noindex")],
                           second_source=[])


class MetadataTests(unittest.TestCase):
    IMAGE = "/api/catalogue-image/12345678-1234-1234-1234-123456789abc"

    def check_page(self, og, twitter, *, configured=True):
        from html import escape
        slug = "image-product"
        url = smoke.WEB + "/san-pham/" + slug
        tags = ['<title>Product</title>', '<meta name="description" content="Description">',
                '<meta name="robots" content="index, follow">',
                '<link rel="canonical" href="' + url + '">']
        tags.extend('<meta property="og:image" content="' + escape(x, quote=True) + '">'
                    for x in og)
        tags.extend('<meta name="twitter:image" content="' + escape(x, quote=True) + '">'
                    for x in twitter)
        html = ("<html><head>" + "".join(tags) + "</head></html>").encode()
        settings = {("product", slug): policy(slug, "custom", image=self.IMAGE)} if configured else {}
        with contextlib.redirect_stdout(io.StringIO()), \
             patch.object(smoke, "request", return_value=(200, {}, html)):
            smoke.canonical_product(slug, "fixture", [settings, settings])

    def test_image_only_policy_requires_both_exact_tags(self):
        expected = smoke.WEB + self.IMAGE
        self.check_page([expected], [expected])

    def test_missing_wrong_or_duplicate_social_image_fails(self):
        expected = smoke.WEB + self.IMAGE
        other = smoke.WEB + "/different-image.webp"
        for og, twitter in [
            ([], [expected]), ([expected], []), ([other], [expected]),
            ([expected], [other]), ([expected, other], [expected]),
            ([expected], [expected, expected]),
        ]:
            with self.subTest(og=og, twitter=twitter):
                with self.assertRaisesRegex(smoke.CheckError, "custom .*image mismatch"):
                    self.check_page(og, twitter)

    def test_unconfigured_images_not_forced(self):
        self.check_page([], [], configured=False)


if __name__ == "__main__":
    unittest.main()
