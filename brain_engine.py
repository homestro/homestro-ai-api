#!/usr/bin/env python3
"""Unified Homestro/MS Handwerk operational brain (stdlib only).

This module syncs the public Shopify catalog, diagnoses compare-at prices,
applies safe Shopify fixes only with a working Admin API token, and persists
rotation/content state. Social publication remains delegated to the reviewed
Meta/Zernio publisher in the Node runtime.
"""
from __future__ import annotations
import json, math, os, random, re, sys, tempfile, traceback, unicodedata
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

DATA_DIR = Path(os.getenv("BRAIN_DATA_DIR", "/data"))
PRODUCT_STATE_PATH = Path(os.getenv("HOMESTRO_PRODUCT_STATE_PATH", str(DATA_DIR / "homestro-product-state.json")))
CTA = "Jetzt entdecken auf homestro.de – sicher bestellen mit 30 Tagen Rückgaberecht."
HOOK_FILE = Path(os.getenv("JARVIS_USED_HOOKS_PATH", str(DATA_DIR / "jarvis-used-hooks.json")))
SHOP = "https://homestro.de"

def now_iso():
    return datetime.now(timezone.utc).isoformat()

def read_json(path, fallback):
    try:
        return json.loads(path.read_text("utf-8"))
    except (OSError, ValueError, TypeError):
        return fallback

def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump(value, out, ensure_ascii=False, indent=2)
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp, path)
    finally:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass

def enterprise_pricing_config():
    defaults = {
        "DE_SHIPPING_COST_UNDER_50_EUR": 6.99,
        "DE_FREE_SHIPPING_THRESHOLD_EUR": 50.00,
        "PAYMENT_FEE_PERCENT": 2.9,
        "PAYMENT_FEE_FIXED_EUR": 0.30,
        "MIN_NET_MARGIN_PERCENT": 20.0,
    }
    path = DATA_DIR / "enterprise-config.json"
    saved = read_json(path, {})
    if not isinstance(saved, dict):
        saved = {}
    resolved = {}
    for key, default in defaults.items():
        raw = os.getenv(key)
        value = raw if raw not in (None, "") else saved.get(key, default)
        try:
            number = float(value)
            resolved[key] = number if number >= 0 else default
        except (TypeError, ValueError):
            resolved[key] = default
    atomic_json(path, resolved)
    return resolved

def request_json(url, *, method="GET", headers=None, body=None, timeout=25):
    req = Request(url, data=body, headers=headers or {}, method=method)
    with urlopen(req, timeout=timeout) as res:
        raw = res.read(12 * 1024 * 1024 + 1)
        if len(raw) > 12 * 1024 * 1024:
            raise ValueError("RESPONSE_TOO_LARGE")
        return json.loads(raw.decode("utf-8"))

def public_catalog():
    data = request_json(SHOP + "/products.json?limit=250",
        headers={"Accept": "application/json", "User-Agent": "HomestroBrain/1.0"})
    rows = data.get("products") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise ValueError("PUBLIC_CATALOG_MISSING_PRODUCTS")
    return [p for p in rows if isinstance(p, dict) and p.get("handle")
        and (not p.get("status") or str(p.get("status")).upper() == "ACTIVE")]

def shopify_graphql(query, variables, token, domain):
    body = json.dumps({"query": query, "variables": variables}).encode()
    envelope = request_json(f"https://{domain}/admin/api/2026-07/graphql.json", method="POST",
        headers={"Accept":"application/json","Content-Type":"application/json",
                 "X-Shopify-Access-Token":token}, body=body)
    errors = envelope.get("errors") or []
    if errors:
        message = " ".join(str(row.get("message") or "") for row in errors if isinstance(row, dict))
        if "authentication required" in message.casefold() or "unauthorized" in message.casefold():
            raise ValueError("Authentication required")
        raise ValueError("ADMIN_GRAPHQL_QUERY_FAILED")
    return envelope.get("data") or {}

def shopify_rest_update_product(product_id, patch, token, domain):
    numeric_id = product_id_number({"id":product_id})
    if not numeric_id or not numeric_id.isdigit():
        raise ValueError("SHOPIFY_PRODUCT_ID_INVALID")
    payload = dict(patch)
    if isinstance(payload.get("variants"), list):
        payload["variants"] = [{key:value for key,value in row.items() if key != "_gid"} for row in payload["variants"]]
    body = json.dumps({"product":{"id":int(numeric_id),**payload}}, ensure_ascii=False).encode("utf-8")
    envelope = request_json(f"https://{domain}/admin/api/2026-07/products/{numeric_id}.json", method="PUT",
        headers={"Accept":"application/json","Content-Type":"application/json",
                 "X-Shopify-Access-Token":token}, body=body)
    product = envelope.get("product") if isinstance(envelope, dict) else None
    if not isinstance(product, dict):
        raise ValueError("SHOPIFY_PRODUCT_WRITE_RESPONSE_INVALID")
    return product

def admin_token(domain):
    direct = (os.getenv("SHOPIFY_ACCESS_TOKEN") or
              os.getenv("SHOPIFY_ADMIN_API_ACCESS_TOKEN") or "").strip()
    if direct:
        return direct, "direct_token"
    client_id = (os.getenv("SHOPIFY_CLIENT_ID") or "").strip()
    secret = (os.getenv("SHOPIFY_CLIENT_SECRET") or "").strip()
    if not client_id or not secret:
        return None, "credentials_missing"
    body = urlencode({"client_id":client_id,"client_secret":secret,
                       "grant_type":"client_credentials"}).encode()
    data = request_json(f"https://{domain}/admin/oauth/access_token", method="POST",
        headers={"Accept":"application/json","Content-Type":"application/x-www-form-urlencoded"}, body=body)
    token = data.get("access_token")
    if not token:
        return None, "token_exchange_rejected"
    return str(token), "client_credentials"

def admin_catalog(token, domain):
    query = """query ActiveProducts($after:String) {
      products(first:250,after:$after,query:"status:active") {
        nodes { id title handle status updatedAt descriptionHtml productType onlineStoreUrl tags featuredMedia { ... on MediaImage { image { url } } } variants(first:250) {
          nodes { id price compareAtPrice availableForSale inventoryQuantity inventoryPolicy inventoryItem { unitCost { amount currencyCode } } }
        } }
        pageInfo { hasNextPage endCursor }
      }
    }"""
    rows, after = [], None
    while True:
        data = shopify_graphql(query, {"after":after}, token, domain)
        connection = data.get("products") if isinstance(data, dict) else None
        if not connection:
            raise ValueError("ADMIN_CATALOG_QUERY_FAILED")
        rows.extend(connection.get("nodes") or [])
        page = connection.get("pageInfo") or {}
        if not page.get("hasNextPage"):
            return rows
        after = page.get("endCursor")
        if not after or len(rows) > 5000:
            raise ValueError("ADMIN_CATALOG_PAGINATION_INVALID")

def infer_product_type(product):
    title = str(product.get("title") or "").casefold()
    tags = " ".join(map(str, product.get("tags") or [])).casefold()
    text = title + " " + tags
    categories = [
        (r"hund|katze|tier|haustier|futterspender|fell|pfote", "Haustierbedarf"),
        (r"trinkflasche|wasserflasche|thermos|isolierflasche", "Trinkflaschen"),
        (r"fitness|massage|hantel|haltung|posture|faszien|sport|yoga", "Fitness & Gesundheit"),
        (r"auto|kfz|fahrzeug|reise|travel|rucksack|gepäck|koffer", "Auto & Reise"),
        (r"kopfhörer|headphone|earbud|übersetzer|elektronik|bluetooth|technik", "Elektronik & Technik"),
        (r"küche|küchen|kochen|backen|geschirr|haushalt", "Küche & Haushalt"),
        (r"garten|terrasse|pflanze|bewässer", "Garten"),
        (r"beauty|pflege|haare|haut|kosmetik", "Beauty & Pflege"),
        (r"baby|kind|spielzeug|spiel", "Baby & Spielzeug"),
        (r"wohn|möbel|deko|licht|lampe|aufbewahrung", "Wohnen & Einrichtung"),
    ]
    for pattern, category in categories:
        if re.search(pattern, text):
            return category
    return "Alltag & Haushalt"

def clean_retail_title(value):
    text = str(value or "")
    text = re.sub(r"[™®©]", "", text)
    text = re.sub(r"(?i)\b(?:new|hot sale|flash sale|best seller|free shipping|dropshipping)\b", "", text)
    text = "".join(ch for ch in text if unicodedata.category(ch) not in {"So", "Sk"})
    return re.sub(r"\s+", " ", re.sub(r"[|_]{1,}", " ", text)).strip(" -–—|")[:120].strip()

def structured_german_description(product, title):
    raw = str(product.get("descriptionHtml") or "")
    text = re.sub(r"(?i)<\s*(?:br|/p|/li|/div|/h[1-6])\s*>", "\n", raw)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html_unescape(text)
    text = re.sub(r"\bKlarna\b", "", text, flags=re.I)
    sentences = []
    for part in re.split(r"[\n.!?]+", text):
        fact = re.sub(r"\s+", " ", part).strip(" •–-:;")
        if len(fact) >= 18 and not re.search(r"(?i)\b(?:klarna|★★★★★|best seller|garantiert|heilt|medizinisch)\b", fact):
            if fact.casefold() not in {item.casefold() for item in sentences}:
                sentences.append(fact[:220])
    if len(sentences) < 3:
        return raw
    hook = sentences[0]
    benefits = sentences[1:5]
    items = "".join("<li>" + html_escape(item) + "</li>" for item in benefits)
    return ("<p>" + html_escape(hook) + "</p><ul>" + items + "</ul>"
        "<p>Versand in Deutschland: 6,99 € unter 50 € Bestellwert, ab 50 € kostenfrei. "
        "30 Tage Rückgaberecht.</p>")

def html_unescape(value):
    import html
    return html.unescape(str(value or ""))

def html_escape(value):
    import html
    return html.escape(str(value or ""), quote=True)

def minimum_price_for_margin(unit_cost, config):
    fee = float(config["PAYMENT_FEE_PERCENT"]) / 100.0
    margin = float(config["MIN_NET_MARGIN_PERCENT"]) / 100.0
    denominator = 1.0 - fee - margin
    if denominator <= 0:
        return None
    threshold = float(config["DE_FREE_SHIPPING_THRESHOLD_EUR"])
    fixed = float(config["PAYMENT_FEE_FIXED_EUR"])
    under = (float(unit_cost) + float(config["DE_SHIPPING_COST_UNDER_50_EUR"]) + fixed) / denominator
    raw = under if under < threshold else max(threshold, (float(unit_cost) + fixed) / denominator)
    return round((int(raw * 100 + 0.999999)) / 100.0, 2)

def clean_handle(title, product_id, reserved):
    value = str(title or "").casefold().replace("ä","ae").replace("ö","oe").replace("ü","ue").replace("ß","ss").replace("™"," ")
    value = unicodedata.normalize("NFKD", value)
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    base = re.sub(r"[^a-z0-9]+", "-", value).strip("-")[:90].strip("-") or "homestro-produkt"
    if base in reserved:
        suffix = re.sub(r"\D", "", str(product_id))[-7:] or "produkt"
        base = (base[:80].rstrip("-") + "-" + suffix).strip("-")
    return base

def plan_handle_updates(products):
    reserved = {str(p.get("handle") or "") for p in products}
    updates = {}
    for product in products:
        old = str(product.get("handle") or "")
        reserved.discard(old)
        new = clean_handle(clean_retail_title(product.get("title")), product.get("id"), reserved)
        reserved.add(new)
        if new != old:
            updates[str(product.get("id") or "")] = new
    return updates

def risky_compare_anchor(price, anchor):
    try:
        price, anchor = float(price), float(anchor)
    except (TypeError, ValueError):
        return False
    if price <= 0:
        return False
    if anchor <= price:
        return True
    ratio = anchor / price
    tiny_discount = (anchor - price) / anchor < 0.05
    artificial_double = 1.98 <= ratio <= 2.02
    return tiny_discount or artificial_double

def product_id_number(product):
    return str(product.get("id") or "").rsplit("/",1)[-1]

def is_marketing_blocked(product):
    tags = {str(tag).strip().casefold() for tag in (product.get("tags") or [])}
    status = str(product.get("status") or "").upper()
    title = str(product.get("title") or "")
    killed_ids = {value.strip() for value in os.getenv("PILOT_KILLED_PRODUCT_IDS", "").split(",") if value.strip().isdigit()}
    product_id = product_id_number(product)
    if (status and status != "ACTIVE") or product_id in killed_ids or product_id == "16104461336958" or \
       bool(tags & {"no-ads","banned","skip-marketing","homestro-ai-rejected"}) or \
       re.search(r"badebürste|hundebürste|katzenbürste|fellbürste|grooming\s+brush", title, re.I):
        return True
    try:
        local = json.loads(PRODUCT_STATE_PATH.read_text("utf-8"))
    except FileNotFoundError:
        return False
    except (OSError, ValueError, TypeError):
        return True
    rows = local if isinstance(local, list) else local.get("products") if isinstance(local, dict) and isinstance(local.get("products"), list) else None
    product_id = product_id_number(product)
    row = next((item for item in rows or [] if product_id_number({"id":item.get("id") or item.get("product_id")}) == product_id), None)
    if row is None and rows is None and isinstance(local, dict):
        row = local.get(product_id)
    if not isinstance(row, dict):
        return False
    return row.get("rejected") is True or row.get("disabled") is True or str(row.get("status") or "").casefold() in {"rejected", "disabled"}

def image_url(product):
    media = product.get("featuredMedia") or {}
    image = (media.get("image") or {}).get("url")
    if not image:
        images = product.get("images") or []
        if images and isinstance(images[0],dict):
            image = images[0].get("src") or images[0].get("url")
    return str(image or "")

def verify_image(url):
    if not url:
        return False
    try:
        from urllib.parse import urlsplit
        parsed = urlsplit(url)
        if parsed.scheme != "https" or parsed.hostname not in {"cdn.shopify.com","homestro.de"}:
            return False
        req = Request(url, method="HEAD", headers={"User-Agent":"HomestroEnterpriseOS/1.0"})
        with urlopen(req, timeout=4) as response:
            return 200 <= response.status < 400
    except HTTPError as exc:
        return False if exc.code in (404,410) else None
    except Exception:
        return None

def verified_images(products):
    urls = {str(p.get("id") or ""): image_url(p) for p in products}
    with ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(verify_image, urls.values()))
    return {pid: ok for pid,ok in zip(urls.keys(),results)}

def definitely_out_of_stock(product):
    variants = (product.get("variants") or {}).get("nodes", [])
    return bool(variants) and all(
        v.get("inventoryQuantity") is not None
        and int(v.get("inventoryQuantity") or 0) <= 0
        and str(v.get("inventoryPolicy") or "DENY").upper() == "DENY"
        for v in variants
    )

def draft_product(product, token, domain):
    mutation = """mutation DraftUnsafeProduct($input:ProductInput!){productUpdate(input:$input){product{id status}userErrors{field message}}}"""
    verify = """query VerifyDraft($id:ID!){product(id:$id){id status}}"""
    try:
        result = shopify_graphql(mutation,{"input":{"id":product["id"],"status":"DRAFT"}},token,domain)
        payload=result.get("productUpdate") or {}
        if payload.get("userErrors"):
            return {"status":"failed","reason":"SHOPIFY_DRAFT_UPDATE_REJECTED"}
        check=shopify_graphql(verify,{"id":product["id"]},token,domain).get("product") or {}
        if str(check.get("status") or "").upper() != "DRAFT":
            return {"status":"failed","reason":"SHOPIFY_DRAFT_NOT_VERIFIED"}
        return {"status":"drafted","product_id":product["id"]}
    except Exception as exc:
        return {"status":"failed","reason":str(exc)[:100] or "SHOPIFY_DRAFT_FAILED"}

def fix_product(product, token, domain, new_handle=None, pricing_config=None):
    pid = product.get("id")
    live = shopify_graphql("query RecheckProduct($id:ID!){product(id:$id){id status tags}}", {"id":pid}, token, domain).get("product") or {}
    if str(live.get("status") or "").upper() != "ACTIVE" or is_marketing_blocked(live):
        return {"price_variants_fixed":0,"compare_at_prices_removed":0,"price_changes":0,"obsolete_tags_removed":0,
            "product_type_filled":0,"handles_cleaned":0,"product_cleaned":False,"fix_errors":["PRODUCT_NO_LONGER_ELIGIBLE"]}
    variants = (product.get("variants") or {}).get("nodes", [])
    variant_updates = []
    compare_at_ids = set()
    price_targets = {}
    pricing_config = pricing_config or enterprise_pricing_config()
    for variant in variants:
        variant_number = str(variant.get("id") or "").rsplit("/", 1)[-1]
        if not variant_number.isdigit():
            continue
        patch = {"id":int(variant_number),"_gid":str(variant.get("id") or "")}
        changed = False
        # No verified reference-price history exists; remove every compare-at anchor.
        if variant.get("compareAtPrice") is not None:
            patch["compare_at_price"] = None
            compare_at_ids.add(str(variant["id"]))
            changed = True
        cost = (variant.get("inventoryItem") or {}).get("unitCost") or {}
        try:
            unit_cost = float(cost.get("amount"))
            current_price = float(variant.get("price"))
        except (TypeError, ValueError):
            unit_cost = current_price = None
        if unit_cost is not None and current_price is not None and str(cost.get("currencyCode") or "").upper() == "EUR":
            target = minimum_price_for_margin(unit_cost, pricing_config)
            if target is not None and target > current_price + 0.0001:
                patch["price"] = f"{target:.2f}"
                price_targets[str(variant["id"])] = target
                changed = True
        if changed:
            variant_updates.append(patch)
    errors = []
    fixed_count = 0
    current_by_id = {}
    remaining_ids = {str(row["_gid"]) for row in variant_updates}
    requested = set(remaining_ids)
    def incomplete(row, live_row):
        if not live_row:
            return True
        variant_id = str(row["_gid"])
        target = price_targets.get(variant_id)
        if target is not None:
            try:
                if abs(float(live_row.get("price")) - target) > 0.011: return True
            except (TypeError, ValueError): return True
        if variant_id in compare_at_ids and live_row.get("compareAtPrice") is not None: return True
        return False
    if variant_updates:
        verify_query = """query VerifyProductAnchors($id:ID!) {
          product(id:$id) { variants(first:250) { nodes { id price compareAtPrice } } }
        }"""
        try:
            shopify_rest_update_product(pid, {"variants":variant_updates}, token, domain)
            verified = shopify_graphql(verify_query, {"id":pid}, token, domain)
            current = (((verified.get("product") or {}).get("variants") or {}).get("nodes") or [])
            current_by_id = {str(row.get("id")):row for row in current}
            remaining = [row for row in variant_updates if incomplete(row, current_by_id.get(str(row["_gid"])))]
            if remaining:
                shopify_rest_update_product(pid, {"variants":remaining}, token, domain)
                verified = shopify_graphql(verify_query, {"id":pid}, token, domain)
                current = (((verified.get("product") or {}).get("variants") or {}).get("nodes") or [])
                current_by_id = {str(row.get("id")):row for row in current}
            remaining_ids = {str(row["_gid"]) for row in variant_updates if incomplete(row, current_by_id.get(str(row["_gid"])))}
            fixed_count = len(requested - remaining_ids)
            for variant in variants:
                live = current_by_id.get(str(variant.get("id")))
                if live:
                    variant["price"] = live.get("price")
                    variant["compareAtPrice"] = live.get("compareAtPrice")
            if remaining_ids:
                errors.append("PRICE_FIX_UNVERIFIED:" + str(len(remaining_ids)))
        except Exception as exc:
            errors.append(str(exc)[:100] or "PRICE_FIX_FAILED")

    tags = [str(t) for t in (product.get("tags") or [])]
    clean = [t for t in tags if t not in {"⚠️-chybi-foto","⚠️-nizka-cena"}]
    if "homestro-ai-processed" not in {t.casefold() for t in clean}: clean.append("homestro-ai-processed")
    title = str(product.get("title") or "")
    existing_description = str(product.get("descriptionHtml") or "")
    product_tags = {str(tag).strip().casefold().replace("_", "-") for tag in tags}
    has_existing_copy = bool(title.strip() or existing_description.strip())
    if has_existing_copy and "seo-refresh-approved" not in product_tags and not (product_tags & {"homestro-content-locked", "seo-optimized", "manual-override", "manual-override-seo"}):
        clean.append("homestro-content-locked")
    if "seo-refresh-approved" in product_tags:
        clean = [tag for tag in clean if tag.strip().casefold() != "seo-refresh-approved"]
        if "homestro-content-locked" not in {tag.strip().casefold() for tag in clean}:
            clean.append("homestro-content-locked")
    # Preserve merchant/manual SEO and any already populated storefront copy.
    # A content refresh requires an explicit, reviewed seo-refresh-approved tag.
    content_locked = bool(product_tags & {"homestro-content-locked", "seo-optimized", "manual-override", "manual-override-seo"})
    refresh_approved = "seo-refresh-approved" in product_tags
    preserve_title = bool(title.strip()) and not refresh_approved
    preserve_description = bool(existing_description.strip()) and not refresh_approved
    new_title = title if preserve_title else clean_retail_title(title)
    product_type = str(product.get("productType") or "").strip()
    new_type = infer_product_type(product) if not product_type or re.search(r"[>/|]", product_type) else product_type
    description_html = existing_description if preserve_description else structured_german_description(product, new_title)
    metadata = {}
    if new_title and new_title != title: metadata["title"] = new_title
    if description_html and description_html != existing_description:
        metadata["body_html"] = description_html
    # Persist a lock once existing content is observed. Never infer that its quality
    # is perfect; the lock means only that automation may not overwrite it.
    if not refresh_approved and (title.strip() or existing_description.strip()) and not content_locked:
        product_tags.add("homestro-content-locked")
        metadata["tags"] = ", ".join(sorted(product_tags))
    if refresh_approved:
        product_tags.discard("seo-refresh-approved")
        product_tags.add("homestro-content-locked")
        metadata["tags"] = ", ".join(sorted(product_tags))
    changed_type = new_type != product_type
    if changed_type:
        metadata["product_type"] = new_type
    changed_handle = bool(new_handle and new_handle != product.get("handle"))
    if changed_handle:
        metadata["handle"] = new_handle
        metadata["redirect_new_handle"] = True
    if clean != tags:
        metadata["tags"] = ", ".join(clean)
    saved_metadata = False
    if metadata:
        try:
            shopify_rest_update_product(pid, metadata, token, domain)
            saved_metadata = True
            if new_title and new_title != title: product["title"] = new_title
            if changed_handle: product["handle"] = new_handle
            if changed_type: product["productType"] = new_type
            product["tags"] = clean
        except Exception as exc:
            errors.append(str(exc)[:100] or "PRODUCT_METADATA_FIX_FAILED")

    removed_count = len(compare_at_ids - remaining_ids)
    price_changed_count = sum(1 for variant_id,target in price_targets.items() if
        variant_id in current_by_id and abs(float(current_by_id[variant_id].get("price") or 0)-target) < 0.011)
    return {"price_variants_fixed":fixed_count,"compare_at_prices_removed":removed_count,"price_changes":price_changed_count,
        "obsolete_tags_removed":int(saved_metadata and clean != tags),
        "product_type_filled":int(saved_metadata and changed_type),
        "handles_cleaned":int(saved_metadata and changed_handle),
        "product_cleaned":bool(fixed_count or (saved_metadata and (clean != tags or changed_type or changed_handle))),
        "fix_errors":errors}
def diagnostics(products):
    issues = []
    for product in products:
        if not str(product.get("productType") or "").strip():
            issues.append({"product_id":product.get("id"),"handle":product.get("handle"),"issue":"MISSING_PRODUCT_TYPE"})
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", str(product.get("handle") or "")):
            issues.append({"product_id":product.get("id"),"handle":product.get("handle"),"issue":"NON_SEO_HANDLE"})
        variants = product.get("variants") or []
        if isinstance(variants, dict):
            variants = variants.get("nodes") or []
        for variant in variants:
            anchor = variant.get("compareAtPrice", variant.get("compare_at_price"))
            if anchor is not None and risky_compare_anchor(variant.get("price"), anchor):
                try:
                    price, compare = float(variant.get("price") or 0), float(anchor)
                except (TypeError, ValueError):
                    continue
                kind = "ARTIFICIAL_2X_ANCHOR" if price > 0 and 1.98 <= compare / price <= 2.02 else "RISKY_COMPARE_AT_PRICE"
                issues.append({"product_id":product.get("id"),"handle":product.get("handle"),
                    "variant_id":variant.get("id"),"price":price,"compare_at_price":compare,"issue":kind})
    return issues

def verified_product_net_margin_percent(product, pricing_config):
    variants = (product.get("variants") or {}).get("nodes", [])
    available = [variant for variant in variants if variant.get("availableForSale") is True]
    if not available:
        return None
    margins = []
    for variant in available:
        cost = (variant.get("inventoryItem") or {}).get("unitCost") or {}
        currency = str(cost.get("currencyCode") or "").upper()
        try:
            price = float(variant.get("price"))
            unit_cost = float(cost.get("amount"))
        except (TypeError, ValueError):
            return None
        if currency != "EUR" or not (price > 0 and unit_cost >= 0 and
                                     math.isfinite(price) and math.isfinite(unit_cost)):
            return None
        shipping = (pricing_config["DE_SHIPPING_COST_UNDER_50_EUR"]
                    if price < pricing_config["DE_FREE_SHIPPING_THRESHOLD_EUR"] else 0.0)
        payment_fee = (price * pricing_config["PAYMENT_FEE_PERCENT"] / 100.0
                       + pricing_config["PAYMENT_FEE_FIXED_EUR"])
        margins.append((price - unit_cost - shipping - payment_fee) / price * 100.0)
    return sum(margins) / len(margins)


def select_product(products, state, hooks, pricing_config=None, image_results=None):
    pricing_config = pricing_config or enterprise_pricing_config()
    if image_results is None:
        image_results = verified_images(products)
    history = state.get("rotation_history", [])
    cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
    recent = []
    for row in history:
        try:
            ts = datetime.fromisoformat(str(row.get("at","")).replace("Z","+00:00"))
            if ts >= cutoff:
                recent.append(row)
        except (ValueError, TypeError):
            pass
    blocked = {str(x.get("product_id")) for x in recent}
    published_blocked = set()
    try:
        publish_cooldown = max(0, min(720, int(os.getenv("PILOT_PRODUCT_PUBLISH_COOLDOWN_HOURS", "72"))))
    except (ValueError, TypeError):
        publish_cooldown = 72
    try:
        external_publishes = json.loads(os.getenv("PILOT_RECENT_PUBLISHED_PRODUCT_IDS", "[]"))
        published_cutoff = datetime.now(timezone.utc) - timedelta(hours=publish_cooldown)
        for row in external_publishes if isinstance(external_publishes, list) else []:
            product_id = str(row.get("product_id") or "")
            stamp = datetime.fromisoformat(str(row.get("published_at") or "").replace("Z", "+00:00"))
            if product_id and stamp.tzinfo and stamp >= published_cutoff:
                published_blocked.add(product_id)
    except (ValueError, TypeError, json.JSONDecodeError):
        published_blocked = set()
    last_four = {str(x.get("product_id")) for x in history[-4:]}
    ranked = []
    for product in products:
        product_id = str(product.get("id") or "")
        if is_marketing_blocked(product) or not product_video_hook(product):
            continue
        if image_results.get(product_id) is not True:
            continue
        margin = verified_product_net_margin_percent(product, pricing_config)
        if margin is not None:
            ranked.append((margin, product))
    ranked.sort(key=lambda row: (-row[0], str(row[1].get("id") or "")))
    fresh = [(margin, product) for margin, product in ranked
             if str(product.get("id")) not in blocked and str(product.get("id")) not in last_four
             and str(product.get("id")) not in published_blocked]
    candidates = fresh or [(margin, product) for margin, product in ranked
                           if str(product.get("id")) not in last_four
                           and str(product.get("id")) not in published_blocked]
    if not candidates:
        return None, None, None
    candidate = candidates[0][1]
    hook = product_video_hook(candidate)
    used = {str(x.get("hook","")).casefold().strip() for x in hooks}
    if hook.casefold().strip() in used:
        hook = next((row for row in product_video_hooks(candidate) if row.casefold().strip() not in used), hook)
    caption = hook + "\n\n" + CTA
    return candidate, hook, caption

def product_video_hooks(product):
    title = str(product.get("title") or "")
    details = str(product.get("descriptionHtml") or "")
    evidence = title + " " + details + " " + str(product.get("productType") or "")
    cases = [
        (r"satin.?haube|schlaf.?haube|duschhaube|bonnet", ["Nächtliches Haar-Chaos bei langem Haar?","Bleibt langes Haar nachts oft hängen?","Suchst du nachts mehr Schutz fürs Haar?"]),
        (r"kopfband für hunde|hund.*(beruhig|angst)|calming.*dog", ["Bad, Reise oder Lärm – wird dein Hund unruhig?","Ist dein Hund bei Lärm schnell unruhig?","Ungewohnte Situationen stressen deinen Hund?"]),
        (r"schlafmaske|sleep mask", ["Stört Licht deine Ruhepause?","Licht im Zimmer hält dich wach?","Du möchtest es beim Ausruhen dunkler?"]),
        (r"kabel.*organizer|elektronik.?organizer|usb.*aufbewahrung", ["Kabel und Ladegeräte lose in der Tasche?","Kleine Kabel – immer schwer zu finden?","Suchst du Ordnung für dein Zubehör?"]),
        (r"auto.?handyhalter|magsafe|lüftungs.?clip|handyhalter|smartphone.*ständer|telefonhalter|faltbar.*(smartphone|handy)", ["Wohin mit dem Smartphone im Auto?","Willst du dein Handy beim Video stabil abstellen?","Du brauchst einen verstellbaren Platz fürs Handy?"]),
        (r"waschhandschuh|mikrofaser.*chenille", ["Staub und Schmutz am Auto?","Schonende Autopflege ist dir wichtig?","Du möchtest dein Fahrzeug selbst reinigen?"]),
        (r"katzen.*spielzeug|katzenspiel|cat toy", ["Deine Katze braucht Abwechslung?","Suchst du Beschäftigung für deine Katze?","Wenn die Katze spielen möchte – was dann?"]),
        (r"reisetasche|duffel|reise.*tasche", ["Zu wenig Platz für den nächsten Ausflug?","Brauchst du eine Tasche für unterwegs?","Reisegepäck soll sich einfach verstauen lassen?"]),
        (r"nachtlicht|led.*licht|pilz", ["Der Weg durchs Zimmer ist nachts dunkel?","Ein sanftes Licht fürs Schlafzimmer gesucht?","Möchtest du nachts schnell Licht im Raum?"]),
        (r"seifenblasen.*(?:pistole|handgerät|gerät|maschine)|bubble.?gun", ["Kleine Gäste suchen noch eine Spielidee?","Wenig Bewegung beim Kinderfest?","Du suchst draußen nach buntem Spielspaß?"]),
        (r"zahn.?bürste|zahnpflege.*hund|fingerzahnbürste", ["Die Zahnpflege beim Haustier ist schwierig?","Möchtest du die Zahnpflege vereinfachen?","Sanfte Zahnpflege für Hund und Katze?"])
    ]
    for pattern, hooks in cases:
        if re.search(pattern, evidence, re.I):
            try: seed = int(product_id_number(product) or "0")
            except ValueError: seed = 0
            return [hooks[(seed + n) % len(hooks)] for n in range(len(hooks))]
    category_cases = [
        (r"übersetzer|kopfhörer|earbud|bluetooth|elektronik|technik", ["Im Gespräch fehlt dir manchmal das passende Wort?", "Musik und Anrufe – wo bleibt dein Komfort unterwegs?", "Suchst du Technik, die im Alltag schnell griffbereit ist?"]),
        (r"küche|kochen|backen|schneid|aufbewahrung|haushalt", ["Beim Kochen fehlt dir oft eine freie Hand?", "Kleine Küchenhelfer – aber wohin damit?", "Suchst du mehr Ordnung bei der täglichen Küchenarbeit?"]),
        (r"reise|koffer|gepäck|rucksack|tasche|auto|fahrzeug", ["Unterwegs fehlt dir schnell der Überblick?", "Wohin mit den wichtigen Dingen auf deiner Reise?", "Im Auto soll alles seinen festen Platz haben?"]),
        (r"wohnen|möbel|deko|licht|lampe|nachtlicht", ["Ein dunkler Platz stört dich im Alltag?", "Suchst du eine praktische Ergänzung für dein Zuhause?", "Mehr Ordnung oder Licht – was fehlt dir gerade?"]),
        (r"garten|terrasse|pflanze|bewässer", ["Deine Pflanzen brauchen regelmäßig Aufmerksamkeit?", "Im Garten zählt jede praktische Handbewegung?", "Möchtest du die Arbeit draußen einfacher organisieren?"]),
        (r"fitness|massage|haltung|faszien|sport|yoga", ["Nach langem Sitzen sehnst du dich nach Bewegung?", "Suchst du eine einfache Ergänzung für dein Training?", "Dein Alltag lässt wenig Platz für Bewegung?"]),
        (r"beauty|pflege|haare|haut|kosmetik|bürste", ["Deine Pflegeroutine soll morgens einfacher starten?", "Suchst du Ordnung für deine tägliche Pflege?", "Wenig Zeit für die tägliche Beauty-Routine?"]),
        (r"baby|kind|spielzeug|spiel", ["Die Kleinen brauchen eine neue Beschäftigungsidee?", "Suchst du etwas für gemeinsame Spielmomente?", "Ein Regentag und die Kinder langweilen sich?"]),
        (r"alltag|haushalt|reiniger|reinigung|organizer|halter", ["Ein kleiner Handgriff kostet dich jeden Tag Zeit?", "Suchst du eine praktische Hilfe für zuhause?", "Diese Alltagssituation kennst du bestimmt – oder?"])
    ]
    for pattern, hooks in category_cases:
        if re.search(pattern, evidence, re.I):
            try: seed = int(product_id_number(product) or "0")
            except ValueError: seed = 0
            return [hooks[(seed + n) % len(hooks)] for n in range(len(hooks))]
    return []

def product_video_hook(product):
    hooks = product_video_hooks(product)
    if not hooks:
        return None
    try: seed = int(product_id_number(product) or "0")
    except ValueError: seed = 0
    return hooks[seed % len(hooks)]

def update_ms_campaigns():
    path = DATA_DIR / "ms-handwerk-campaigns.json"
    safe = {
      "business":"MS Handwerkservice",
      "location":"Kempten 87xxx",
      "services":["Renovierung","Spachtelarbeiten","Laminat und Vinyl","Kleinreparaturen","Terrassen"],
      "claims":["Saubere und zuverlässige Arbeit","Faire Preise","Kurzfristige Termine möglich","Kostenlose Besichtigung"],
      "banned_claims":["Maler","Malerarbeiten"],
      "updated_at":now_iso(),
      "status":"ready_for_review"
    }
    atomic_json(path, safe)
    return safe

def run():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    pricing_config = enterprise_pricing_config()
    state_path = DATA_DIR / "brain-state.json"
    prior = read_json(state_path, {})
    domain = (os.getenv("SHOPIFY_STORE_DOMAIN") or "").strip().removeprefix("https://").removeprefix("http://").strip("/")
    admin_status, admin_source = "unavailable", "none"
    fixed = cleaned = types_filled = handles_cleaned = products_cleaned = 0
    processed_batch = []
    compare_at_removed = drafted_count = 0
    fix_errors = []
    sourcing_audit = {"image_checked":0,"missing_or_broken_images":0,"verified_out_of_stock":0,"drafted":[],"draft_failures":[]}
    pricing_audit = {"variants_checked":0,"cost_verified":0,"net_profit_verified":0,"net_profit_total_eur":0.0,
        "average_net_profit_eur":None,"average_net_margin_percent":None,"below_min_margin_count":0,
        "min_net_margin_percent":None,"price_changes":0,"compare_at_unverified_removed":0,
        "config":pricing_config}
    products, source = [], "public_products_json"
    image_results = {}
    issues_before = []
    if domain:
        try:
            token, admin_source = admin_token(domain)
            if token:
                products = admin_catalog(token, domain)
                source, admin_status = "shopify_admin_active", "authenticated"
                image_results = verified_images(products)
                unsafe = []
                for p in products:
                    pid = str(p.get("id") or "")
                    image_state = image_results.get(pid)
                    sourcing_audit["image_checked"] += int(bool(image_url(p)))
                    out_of_stock = definitely_out_of_stock(p)
                    if image_state is False:
                        sourcing_audit["missing_or_broken_images"] += 1
                    if out_of_stock:
                        sourcing_audit["verified_out_of_stock"] += 1
                    if out_of_stock or image_state is False:
                        unsafe.append((p, "VERIFIED_OUT_OF_STOCK" if out_of_stock else "IMAGE_MISSING_OR_HTTP_404"))
                for p, reason in unsafe:
                    drafted = draft_product(p, token, domain)
                    if drafted.get("status") == "drafted":
                        p["status"] = "DRAFT"
                        drafted_count += 1
                        sourcing_audit["drafted"].append({"product_id":p.get("id"),"reason":reason})
                    else:
                        sourcing_audit["draft_failures"].append({"product_id":p.get("id"),"reason":drafted.get("reason")})
                issues_before = diagnostics(products)
                safe_products = [p for p in products if str(p.get("status") or "").upper()=="ACTIVE" and not is_marketing_blocked(p)]
                manifest_path = DATA_DIR / "shopify-processed-products.json"
                manifest = read_json(manifest_path, {"schema_version":1,"products":{}})
                if not isinstance(manifest, dict): manifest = {"schema_version":1,"products":{}}
                manifest_rows = manifest.get("products")
                if not isinstance(manifest_rows, dict): manifest_rows = {}
                # Discard legacy entries inferred only from the old Shopify tag;
                # they did not confirm that this new write-back completed.
                manifest_rows = {pid:row for pid,row in manifest_rows.items()
                    if not isinstance(row, dict) or row.get("status") != "previously_processed_tag"}
                eligible_batch = [p for p in safe_products if str(p.get("id") or "") not in manifest_rows][:15]
                batch_ids = {str(p.get("id") or "") for p in eligible_batch}
                manifest["products"] = manifest_rows
                manifest["updated_at"] = now_iso()
                atomic_json(manifest_path, manifest)
                handle_updates = plan_handle_updates(eligible_batch)
                for p in safe_products:
                    variants = (p.get("variants") or {}).get("nodes",[])
                    for variant in variants:
                        pricing_audit["variants_checked"] += 1
                        cost = (variant.get("inventoryItem") or {}).get("unitCost") or {}
                        unit_cost = cost.get("amount")
                        price = variant.get("price")
                        currency = str(cost.get("currencyCode") or "").upper()
                        try:
                            price, unit_cost = float(price), float(unit_cost)
                        except (TypeError, ValueError):
                            continue
                        if price > 0 and unit_cost >= 0 and currency == "EUR":
                            pricing_audit["cost_verified"] += 1
                            shipping = pricing_config["DE_SHIPPING_COST_UNDER_50_EUR"] if price < pricing_config["DE_FREE_SHIPPING_THRESHOLD_EUR"] else 0.0
                            payment_fee = price * pricing_config["PAYMENT_FEE_PERCENT"] / 100.0 + pricing_config["PAYMENT_FEE_FIXED_EUR"]
                            net_profit = price - unit_cost - shipping - payment_fee
                            margin = net_profit / price * 100.0
                            pricing_audit["net_profit_verified"] += 1
                            pricing_audit["net_profit_total_eur"] += net_profit
                            pricing_audit["below_min_margin_count"] += int(margin < pricing_config["MIN_NET_MARGIN_PERCENT"])
                            pricing_audit["min_net_margin_percent"] = margin if pricing_audit["min_net_margin_percent"] is None else min(pricing_audit["min_net_margin_percent"], margin)
                            pricing_audit.setdefault("_margins", []).append(margin)
                            pricing_audit.setdefault("_profits", []).append(net_profit)
                    if str(p.get("id") or "") in batch_ids:
                        counts = fix_product(p, token, domain, handle_updates.get(str(p.get("id") or "")), pricing_config)
                        if not counts["fix_errors"]:
                            verify = shopify_graphql("query VerifyProcessedProduct($id:ID!){product(id:$id){id title status updatedAt tags}}", {"id":p["id"]}, token, domain).get("product") or {}
                            if str(verify.get("status") or "").upper() == "ACTIVE" and not is_marketing_blocked(verify):
                                manifest_rows[str(p["id"])] = {"status":"processed","updated_at":verify.get("updatedAt"),"title":verify.get("title")}
                                processed_batch.append({"id":str(p["id"]),"title":verify.get("title"),"updated_at":verify.get("updatedAt")})
                                atomic_json(manifest_path, {"schema_version":1,"updated_at":now_iso(),"products":manifest_rows})
                    else:
                        counts = {"price_variants_fixed":0,"compare_at_prices_removed":0,"obsolete_tags_removed":0,
                                  "product_type_filled":0,"handles_cleaned":0,"product_cleaned":False,"fix_errors":[]}
                    fixed += counts["price_variants_fixed"]
                    compare_at_removed += counts["compare_at_prices_removed"]
                    pricing_audit["compare_at_unverified_removed"] += counts["compare_at_prices_removed"]
                    pricing_audit["price_changes"] += counts.get("price_changes", 0)
                    cleaned += counts["obsolete_tags_removed"]
                    types_filled += counts["product_type_filled"]
                    handles_cleaned += counts["handles_cleaned"]
                    products_cleaned += int(counts["product_cleaned"])
                    fix_errors.extend({"product_id":p.get("id"),"reason":reason} for reason in counts["fix_errors"])
                if pricing_audit["net_profit_verified"]:
                    pricing_audit["average_net_profit_eur"] = round(pricing_audit["net_profit_total_eur"] / pricing_audit["net_profit_verified"], 2)
                    pricing_audit["average_net_margin_percent"] = round(sum(pricing_audit.pop("_margins", [])) / pricing_audit["net_profit_verified"], 2)
                    pricing_audit["net_profit_total_eur"] = round(pricing_audit["net_profit_total_eur"], 2)
                    pricing_audit.pop("_profits", None)
        except HTTPError as exc:
            admin_status = "authentication_required" if exc.code in (401,403) else f"http_{exc.code}"
        except Exception as exc:
            message = str(exc).casefold()
            admin_status = "authentication_required" if "authentication required" in message or "unauthorized" in message else "request_failed"
    if not products:
        products = public_catalog()
        source = "public_products_json_fallback"
        issues_before = diagnostics(products)
        image_results = verified_images(products)
    safe_products = [p for p in products if str(p.get("status") or "").upper()=="ACTIVE" and not is_marketing_blocked(p)]
    feed = {"generated_at":now_iso(),"source":source,"products":safe_products}
    atomic_json(DATA_DIR / "active-feed.json", feed)
    issues_after = diagnostics(safe_products)
    atomic_json(DATA_DIR / "store-diagnostics.json", {
        "generated_at":now_iso(),"active_products":len(products),"issues_found":len(issues_before),
        "issues_remaining":len(issues_after),"issues_fixed_this_run":max(0,len(issues_before)-len(issues_after)),
        "products_cleaned_count":products_cleaned,"price_fixes":fixed,"compare_at_prices_removed":compare_at_removed,
        "sourcing_audit":sourcing_audit,"pricing_audit":pricing_audit,"products_drafted":drafted_count,
        "obsolete_tags_removed":cleaned,"product_types_filled":types_filled,
        "handles_cleaned":handles_cleaned,"fix_errors":fix_errors,
        "shopify_batch_writeback":{"batch_limit":15,"eligible_this_cycle":len(eligible_batch) if admin_status=="authenticated" else 0,
            "processed_this_cycle":processed_batch,"processed_manifest":str(DATA_DIR / "shopify-processed-products.json")},
        "admin_auth":admin_status,"admin_credential_source":admin_source,
        "issues":issues_after
    })
    hooks = read_json(HOOK_FILE, [])
    if isinstance(hooks, dict): hooks = hooks.get("events", [])
    if not isinstance(hooks, list): hooks = []
    candidate, hook, caption = select_product(safe_products, prior, hooks,
        pricing_config=pricing_config, image_results=image_results)
    if candidate and hook:
        product_id = str(candidate.get("id") or "")
        event = {"at":now_iso(),"product_id":product_id,"hook":hook,"status":"prepared"}
        hooks.append(event)
        hooks = hooks[-20000:]
        atomic_json(HOOK_FILE, hooks)
        rotation = (prior.get("rotation_history") or []) + [event]
        prior.update({"last_selected_product":candidate.get("title"),
            "last_selected_product_id":product_id,"last_hook":hook,"last_caption":caption,
            "last_prepared_at":event["at"],"rotation_history":rotation[-500:]})
    product_economics = []
    for product in safe_products:
        product_id = product_id_number(product)
        margin = verified_product_net_margin_percent(product, pricing_config)
        if product_id and margin is not None:
            product_economics.append({"product_id":product_id,"net_margin_percent":round(margin,4),
                "net_margin_verified":True,"active":str(product.get("status") or "").upper()=="ACTIVE"})
    ms = update_ms_campaigns()
    prior.update({"status":"ACTIVE","last_run_at":now_iso(),"products_synced":len(products),"eligible_marketing_products":len(safe_products),
        "diagnostics_issues_found":len(issues_after),"price_fixes":fixed,"obsolete_tags_removed":cleaned,"products_cleaned_count":products_cleaned,"product_types_filled":types_filled,"handles_cleaned":handles_cleaned,
        "compare_at_prices_removed":compare_at_removed,"products_drafted":drafted_count,"sourcing_audit":sourcing_audit,"pricing_audit":pricing_audit,
        "catalog_source":source,"admin_auth":admin_status,"ad_spend_eur":0.0,
        "ms_handwerk_ready":True,"last_post_ids":prior.get("last_post_ids",[])})
    atomic_json(state_path, prior)
    return {"status":"ACTIVE","products_synced":len(products),"eligible_marketing_products":len(safe_products),"diagnostics_issues_found":len(issues_after),
        "price_fixes":fixed,"obsolete_tags_removed":cleaned,"products_cleaned_count":products_cleaned,
        "compare_at_prices_removed":compare_at_removed,"products_drafted":drafted_count,"sourcing_audit":sourcing_audit,"pricing_audit":pricing_audit,
        "product_types_filled":types_filled,"handles_cleaned":handles_cleaned,
        "shopify_batch_writeback":{"batch_limit":15,"eligible_this_cycle":len(eligible_batch) if admin_status=="authenticated" else 0,
            "processed_this_cycle":processed_batch,"processed_manifest":str(DATA_DIR / "shopify-processed-products.json")},
        "issues_fixed_this_run":max(0,len(issues_before)-len(issues_after)),"admin_auth":admin_status,
        "catalog_source":source,"selected_product":candidate.get("title") if candidate else None,
        "selected_product_id":candidate.get("id") if candidate else None,
        "product_economics":product_economics,"hook":hook,"caption":caption,"ms_handwerk_ready":bool(ms),"ad_spend_eur":0.0}

def main():
    command = sys.argv[1] if len(sys.argv)>1 else "run"
    if command == "status":
        state = read_json(DATA_DIR/"brain-state.json", {})
        print(json.dumps(state,ensure_ascii=False))
        return
    try:
        result = run()
        print(json.dumps(result,ensure_ascii=False))
    except Exception as exc:
        frames = traceback.extract_tb(sys.exc_info()[2])
        origin = frames[-1] if frames else None
        detail = str(exc)[:140]
        if origin:
            detail += " at " + origin.name + ":" + str(origin.lineno)
        print(json.dumps({"status":"FAILED","reason":detail},ensure_ascii=False))
        sys.exit(1)

if __name__ == "__main__":
    main()
