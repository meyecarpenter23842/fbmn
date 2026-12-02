"""Read-only production SEO acceptance. Log only fixed check labels and counts."""
import json
import re
import sys
from html.parser import HTMLParser
from urllib.error import HTTPError
from urllib.parse import quote, urljoin
from urllib.request import HTTPRedirectHandler, Request, build_opener

API = "https://futurebook-mien-nam-public-api-staging.fbmn-alibaba240185.workers.dev"
WEB = "https://www.fbmn.vn"
MAX_BYTES = 8_000_000
SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,99}$")
IMAGE = re.compile(r"^/api/catalogue-image/[0-9a-f-]{36}$")
# The two legacy URLs reported by production during the first VPS cutover.
# If a product is later retired, do not demand that it become public again.
CUTOVER_ALIASES = (
    "sku-bc5ba0f95cef7a01c759144a59d10133",
    "sku-83f02ffe944e23fa1f95889ff35f0278",
)


class CheckError(Exception):
    pass


def need(condition, label):
    if not condition:
        raise CheckError(label)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = build_opener(NoRedirect())


def request(url, label, expected=(200,), accept="application/json"):
    try:
        req = Request(url, headers={
            "Accept": accept, "Cache-Control": "no-cache",
            # Ask Next.js to emit complete metadata before streaming the page.
            "User-Agent": "Twitterbot/1.0" if accept == "text/html" else "FBMN-live-seo-smoke/1.0",
        }, method="GET")
        try:
            response = OPENER.open(req, timeout=25)
        except HTTPError as exc:
            response = exc
        with response:
            status = response.code
            need(status in expected, f"{label}: unexpected HTTP {status}")
            raw = response.read(MAX_BYTES + 1)
            need(len(raw) <= MAX_BYTES, f"{label}: oversized response")
            return status, response.headers, raw
    except CheckError:
        raise
    except Exception:
        raise CheckError(f"{label}: network/read failure") from None


def json_response(raw, label):
    try:
        return json.loads(raw)
    except (ValueError, UnicodeError):
        raise CheckError(f"{label}: invalid JSON") from None


def seo(source):
    label = "seo-" + source
    _, headers, raw = request(API + "/v1/public/seo?contentSource=" + source, label)
    need("no-store" in headers.get("Cache-Control", "").lower(), label + ": cache policy")
    body = json_response(raw, label)
    need(isinstance(body, dict) and set(body) == {"data"}, label + ": envelope")
    data = body["data"]
    need(isinstance(data, dict) and set(data) == {"items"}, label + ": payload")
    items = data["items"]
    need(isinstance(items, list) and len(items) <= 10000, label + ": items")
    settings = {}
    for item in items:
        need(isinstance(item, dict), label + ": invalid item")
        need({"kind", "slug", "mode"} <= item.keys()
             and item.keys() <= {"kind", "slug", "mode", "title", "description", "image"},
             label + ": unexpected fields")
        kind, slug, mode = item["kind"], item["slug"], item["mode"]
        need(kind in ("product", "category", "article", "promotion")
             and isinstance(slug, str) and SLUG.fullmatch(slug)
             and mode in ("custom", "noindex"), label + ": invalid policy")
        if mode == "noindex":
            need(set(item) == {"kind", "slug", "mode"}, label + ": noindex fields")
        for key, maximum in (("title", 180), ("description", 400)):
            if key in item:
                value = item[key]
                need(isinstance(value, str) and len(value) <= maximum
                     and not any(c in "<>" or ord(c) < 32 or ord(c) == 127 for c in value),
                     label + ": invalid metadata")
        if "image" in item:
            need(kind == "product" and isinstance(item["image"], str)
                 and IMAGE.fullmatch(item["image"]), label + ": image")
        key = (kind, slug)
        need(key not in settings, label + ": duplicate policy")
        settings[key] = item
    print(f"{label}: HTTP 200, no-store, allowlist PASS, items={len(items)}")
    return settings


def products(query, label, allow_missing=False):
    status, _, raw = request(API + "/v1/public/products?" + query, label,
                             (200, 404) if allow_missing else (200,))
    if status == 404:
        return []
    data = json_response(raw, label)
    rows = data.get("data") if isinstance(data, dict) else None
    need(isinstance(rows, list), label + ": products shape")
    return rows


class PageMetadata(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_title = False
        self.title = ""
        self.canonical = []
        self.description = []
        self.robots = []
        self.og_images = []
        self.twitter_images = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "title":
            self.in_title = True
        elif tag == "link" and attrs.get("rel", "").lower() == "canonical":
            self.canonical.append(attrs.get("href", ""))
        elif tag == "meta":
            name = attrs.get("name", "").lower()
            if name == "description":
                self.description.append(attrs.get("content", ""))
            elif name == "robots":
                self.robots.append(attrs.get("content", "").lower())
            if attrs.get("property", "").lower() == "og:image":
                self.og_images.append(attrs.get("content", ""))
            if name == "twitter:image":
                self.twitter_images.append(attrs.get("content", ""))

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


def canonical_product(slug, label, maps):
    need(isinstance(slug, str) and SLUG.fullmatch(slug), label + ": slug")
    url = WEB + "/san-pham/" + quote(slug, safe="")
    _, _, raw = request(url, label, accept="text/html")
    parser = PageMetadata()
    parser.feed(raw.decode("utf-8", errors="replace"))
    need(bool(parser.title.strip()) and len(parser.description) == 1
         and bool(parser.description[0].strip()) and parser.canonical == [url],
         label + ": missing/incorrect metadata or canonical")
    policies = [m.get(("product", slug)) for m in maps]
    # Product policies should be independent of legacy/CMS article selection.
    need(policies[0] == policies[1], label + ": policy drift; recheck")
    policy = policies[0] or {}
    noindex = any("noindex" in re.split(r"[,\s]+", x) for x in parser.robots)
    need(noindex == (policy.get("mode") == "noindex"), label + ": robots mismatch")
    if policy.get("mode") == "custom":
        for key, actual in (("title", parser.title), ("description", parser.description[0])):
            value = policy.get(key, "").strip()
            if value:
                need(actual.strip() == value, label + ": custom " + key + " mismatch")
        image = policy.get("image")
        if image:
            need(isinstance(image, str) and IMAGE.fullmatch(image),
                 label + ": invalid configured image")
            expected_image = WEB + image
            # applySeoSetting replaces both social image arrays with the
            # one approved absolute URL; missing, extra or stale images fail.
            need(parser.og_images == [expected_image], label + ": custom og:image mismatch")
            need(parser.twitter_images == [expected_image],
                 label + ": custom twitter:image mismatch")
    print(label + ": HTTP 200, canonical, title, description, robots, configured image PASS")


def main():
    maps = [seo("legacy"), seo("cms")]
    status, _, raw = request(API + "/v1/public/seo?contentSource=invalid", "seo-invalid", (400,))
    body = json_response(raw, "seo-invalid")
    need(isinstance(body, dict) and body.get("error", {}).get("code") == "invalid_query",
         "seo-invalid: error contract")
    print(f"seo-invalid: HTTP {status} PASS")
    product_policies = [
        {slug: item for (kind, slug), item in m.items() if kind == "product"}
        for m in maps
    ]
    need(product_policies[0] == product_policies[1],
         "product SEO policy drift between content sources")
    policies = product_policies[0]
    seen = set()
    rechecked = 0
    redirected = 0
    direct = 0

    def check_product(slug, label):
        if slug not in seen:
            canonical_product(slug, label, maps)
            seen.add(slug)

    for i, alias in enumerate(CUTOVER_ALIASES, 1):
        label = f"cutover-alias-{i}"
        rows = products("slug=" + quote(alias, safe=""), label, allow_missing=True)
        if not rows:
            print(label + ": retired/unpublished; not reintroduced")
            continue
        need(len(rows) == 1 and isinstance(rows[0], dict), label + ": ambiguous alias")
        slug = rows[0].get("slug")
        need(isinstance(slug, str) and SLUG.fullmatch(slug), label + ": invalid canonical slug")
        if slug == alias:
            # Some sku-* URLs are the currently published canonical slug,
            # rather than an alias requiring a redirect.
            check_product(slug, label + "-direct")
            direct += 1
        else:
            target = WEB + "/san-pham/" + quote(slug, safe="")
            url = WEB + "/san-pham/" + alias
            status, headers, _ = request(url, label, (301, 308), accept="text/html")
            need(urljoin(url, headers.get("Location", "")) == target, label + ": redirect target")
            print(f"{label}: HTTP {status}, permanent redirect PASS")
            check_product(slug, label + "-canonical")
            redirected += 1
        rechecked += 1

    # Cover each available override mode even if the affected URLs already
    # fill the ordinary two-page sample. Prefer custom text overrides over
    # custom entries without text; an empty policy feed is not a policy test.
    covered = {}
    for mode in ("noindex", "custom"):
        candidates = sorted(
            (slug for slug, item in policies.items() if item["mode"] == mode),
            key=lambda slug: (
                -int(mode == "custom" and any(
                    policies[slug].get(key, "").strip() for key in ("title", "description")
                )),
                slug,
            ),
        )
        if not candidates:
            covered[mode] = 0
            print("product-policy-" + mode + ": no published policy; not applicable")
            continue
        # Always sample the preferred candidate. No arbitrary product may
        # substitute for a published override that actually exists.
        slug = candidates[0]
        check_product(slug, "product-policy-" + mode)
        covered[mode] = 1
        print("product-policy-" + mode + ": live page verified")

    # A custom text sample need not have an image. Independently sample an
    # image-bearing custom policy whenever one exists, including image-only.
    image_candidates = sorted(
        slug for slug, item in policies.items()
        if item["mode"] == "custom" and item.get("image")
    )
    image_checked = 0
    if image_candidates:
        slug = next((slug for slug in image_candidates if slug in seen), image_candidates[0])
        check_product(slug, "product-policy-image")
        image_checked = 1
        print("product-policy-image: both social image tags verified")
    else:
        print("product-policy-image: no published image override; not applicable")

    # Fill only the remaining general sample slots with arbitrary products.
    if len(seen) < 2:
        for row in products("limit=20", "public-products"):
            need(isinstance(row, dict), "public-products: invalid entry")
            slug = row.get("slug")
            need(isinstance(slug, str) and SLUG.fullmatch(slug), "public-products: invalid slug")
            check_product(slug, f"public-product-{len(seen) + 1}")
            if len(seen) >= 2:
                break
    need(len(seen) >= 2, "insufficient published products for two-page metadata acceptance")
    print(f"FBMN_LIVE_SEO_PASS aliases_rechecked={rechecked} "
          f"direct={direct} redirected={redirected} canonical_pages={len(seen)} "
          f"noindex_checked={covered['noindex']} custom_checked={covered['custom']} "
          f"image_checked={image_checked}")


if __name__ == "__main__":
    try:
        main()
    except CheckError as exc:
        print("FBMN_LIVE_SEO_FAIL " + str(exc), file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("FBMN_LIVE_SEO_FAIL unexpected response or parser error", file=sys.stderr)
        sys.exit(1)
