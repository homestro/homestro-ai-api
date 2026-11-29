"""Read the configured Homestro feed and rank purchase candidates using verified costs."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import sqlite3
import fcntl
import urllib.error
import urllib.request
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlsplit

import httpx

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
PILOT_SOURCE = REPOSITORY_ROOT / "homestro-marketing-pilot"
if str(PILOT_SOURCE) not in __import__("sys").path:
    __import__("sys").path.insert(0, str(PILOT_SOURCE))

from adtech_pilot.feed_manager import ProductFeedManager  # noqa: E402
from adtech_pilot.media_buyer import MetaAdLibraryClient, PlanAuditStore  # noqa: E402
from adtech_pilot.product_selection import select_cost_candidates  # noqa: E402

logger = logging.getLogger("homestro.agents.product_hunter")
_TREND_AUDIT_KIND = "product_trend_queue"
_TREND_MEMORY_CACHE: tuple[datetime, dict[str, Any]] | None = None
_MARKETING_BLOCKED_PRODUCT_IDS = {"16104461336958"}
_MARKETING_BLOCKED_TAGS = {"no-ads", "banned", "skip-marketing"}
_TREND_STOPWORDS = {
    "aber", "alle", "auch", "dass", "dein", "deine", "dieser", "dieses",
    "eine", "einer", "eines", "fuer", "from", "home", "ihre", "jetzt",
    "oder", "sein", "sind", "that", "this", "und", "with", "your",
}


def _bounded_int(env: dict[str, str], name: str, default: int, maximum: int) -> int:
    try:
        return max(1, min(int(env.get(name, str(default))), maximum))
    except (TypeError, ValueError):
        return default


def _search_terms(products: list[dict[str, Any]], env: dict[str, str]) -> list[str]:
    configured = env.get("META_AD_LIBRARY_SEARCH_TERMS", "")
    terms = [part.strip()[:80] for part in re.split(r"[,\n;]", configured) if part.strip()]
    if not terms:
        counts: Counter[str] = Counter()
        for product in products:
            category = str(
                product.get("product_type") or product.get("google_product_category") or ""
            ).strip()
            if category:
                counts[category] += 1
        terms = [category for category, _ in counts.most_common(5)]
    if not terms:
        terms = ["Wohnen", "Küche", "Haushalt", "Garten"]
    limit = _bounded_int(env, "META_AD_LIBRARY_MAX_TERMS", 3, 5)
    unique: list[str] = []
    seen: set[str] = set()
    for term in terms:
        key = term.casefold()
        if key not in seen:
            unique.append(term)
            seen.add(key)
        if len(unique) >= limit:
            break
    return unique


def _tokens(value: str) -> set[str]:
    return {
        token
        for token in re.findall(r"[a-zäöüß]{4,}", value.casefold())
        if token not in _TREND_STOPWORDS
    }


def _ad_age_days(started_at: str | None, *, now: datetime) -> int | None:
    if not started_at:
        return None
    try:
        started = datetime.fromisoformat(str(started_at).replace("Z", "+00:00"))
        if started.tzinfo is None:
            started = started.replace(tzinfo=UTC)
        return max(0, (now - started.astimezone(UTC)).days)
    except (TypeError, ValueError, OverflowError):
        return None


async def _scan_meta_trends(
    products: list[dict[str, Any]], env: dict[str, str]
) -> dict[str, Any]:
    """Read bounded active German ads, cache scans and persist review-only proposals."""
    global _TREND_MEMORY_CACHE
    token = (env.get("META_AD_LIBRARY_ACCESS_TOKEN") or env.get("META_ACCESS_TOKEN") or "").strip()
    if not token:
        return {"status": "skipped", "reason": "META_AD_LIBRARY_ACCESS_TOKEN_MISSING"}

    interval_hours = _bounded_int(env, "META_AD_LIBRARY_SCAN_INTERVAL_HOURS", 6, 72)
    store: PlanAuditStore | None = None
    try:
        store = PlanAuditStore(Path(env.get("PILOT_AUDIT_DB_PATH", "/data/adtech-pilot/audit.sqlite3")))
    except (OSError, sqlite3.Error):
        logger.warning("product_hunter_trend_audit_unavailable")

    if store is not None:
        try:
            previous = await store.latest_record(_TREND_AUDIT_KIND)
            if previous:
                created = datetime.fromisoformat(str(previous["created_at"]).replace("Z", "+00:00"))
                if created.tzinfo is None:
                    created = created.replace(tzinfo=UTC)
                age_seconds = (datetime.now(UTC) - created.astimezone(UTC)).total_seconds()
                cached_payload = previous.get("payload")
                if age_seconds < interval_hours * 3600 and isinstance(cached_payload, dict):
                    _TREND_MEMORY_CACHE = (created.astimezone(UTC), cached_payload)
                    return {
                        **cached_payload,
                        "queue_status": "persisted_for_review",
                        "cache_hit": True,
                    }
        except (OSError, sqlite3.Error, KeyError, TypeError, ValueError):
            logger.warning("product_hunter_trend_cache_read_failed")
    if _TREND_MEMORY_CACHE is not None:
        cached_at, cached_payload = _TREND_MEMORY_CACHE
        if (datetime.now(UTC) - cached_at).total_seconds() < interval_hours * 3600:
            return {
                **cached_payload,
                "queue_status": "audit_unavailable",
                "cache_hit": True,
            }

    terms = _search_terms(products, env)
    limit = _bounded_int(env, "META_AD_LIBRARY_ADS_PER_TERM", 15, 25)
    minimum_age = _bounded_int(env, "META_AD_LIBRARY_MIN_TREND_AGE_DAYS", 7, 30)
    errors: list[str] = []
    ads_by_id: dict[str, dict[str, Any]] = {}
    client = MetaAdLibraryClient(
        token, api_version=env.get("META_GRAPH_VERSION", "v26.0").strip() or "v26.0"
    )
    for term in terms:
        try:
            ads = await client.search([term], country="DE", limit=limit, active_only=True)
        except httpx.HTTPStatusError as exc:
            errors.append(f"META_AD_LIBRARY_HTTP_{exc.response.status_code}")
            if exc.response.status_code in {400, 401, 403, 404, 429}:
                break
            continue
        except httpx.HTTPError as exc:
            errors.append(f"META_AD_LIBRARY_{type(exc).__name__.upper()}")
            break
        except (ValueError, TypeError):
            errors.append("META_AD_LIBRARY_INVALID_RESPONSE")
            break
        except Exception:
            errors.append("META_AD_LIBRARY_SCAN_FAILED")
            break
        for ad in ads:
            library_id = str(ad.library_id).strip()
            if library_id:
                row = ads_by_id.setdefault(library_id, {"ad": ad, "terms": set()})
                row["terms"].add(term)

    now = datetime.now(UTC)
    product_tokens = {
        str(product.get("id", "")): _tokens(" ".join(
            str(product.get(key) or "")
            for key in ("title", "product_type", "google_product_category", "tags")
        ))
        for product in products
        if str(product.get("id", "")).strip()
    }
    product_by_id = {str(product.get("id", "")): product for product in products}
    ranked_ads: list[dict[str, Any]] = []
    matched_scores: dict[str, dict[str, Any]] = {}
    suggestions: list[dict[str, Any]] = []
    for library_id, observed in ads_by_id.items():
        ad = observed["ad"]
        age_days = _ad_age_days(ad.started_at, now=now)
        if age_days is None or age_days < minimum_age:
            continue
        score = min(100, round(age_days * 100 / 14))
        copy = [str(text)[:500] for text in ad.ad_copy[:2]]
        ad_tokens = _tokens(" ".join(copy))
        matches = []
        for product_id, tokens in product_tokens.items():
            overlap = sorted(tokens.intersection(ad_tokens))
            if len(overlap) >= 2:
                matches.append((product_id, overlap))
        matched_ids = [product_id for product_id, _ in matches]
        ranked_ads.append({
            "library_id": library_id,
            "page_name": str(ad.page_name)[:160],
            "started_at": ad.started_at,
            "observed_age_days": age_days,
            "longevity_score": score,
            "signal": "durable_ad_signal" if age_days >= 14 else "emerging_ad_signal",
            "matched_search_terms": sorted(observed["terms"]),
            "matched_product_ids": matched_ids,
            "copy": copy,
            "snapshot_url": ad.snapshot_url,
        })
        for product_id, overlap in matches:
            current = matched_scores.get(product_id)
            if current is None or score > current["longevity_score"]:
                product = product_by_id[product_id]
                matched_scores[product_id] = {
                    "product_id": product_id,
                    "title": str(product.get("title", ""))[:200],
                    "longevity_score": score,
                    "observed_longest_ad_age_days": age_days,
                    "matched_ad_ids": [library_id],
                    "matched_terms": overlap,
                    "review_signal": "public_active_ad_copy_overlap_and_start_age_only",
                }
            elif library_id not in current["matched_ad_ids"]:
                current["matched_ad_ids"].append(library_id)
        if not matched_ids:
            suggestions.append({
                "suggestion_id": library_id,
                "status": "awaiting_product_research",
                "source": "official_meta_ad_library",
                "country": "DE",
                "page_name": str(ad.page_name)[:160],
                "started_at": ad.started_at,
                "observed_age_days": age_days,
                "longevity_score": score,
                "search_terms": sorted(observed["terms"]),
                "ad_copy": copy,
                "snapshot_url": ad.snapshot_url,
                "product_url": None,
                "price_verified": False,
                "availability_verified": False,
                "needs_manual_product_match": True,
            })

    ranked_ads.sort(key=lambda item: (-item["longevity_score"], item["library_id"]))
    matched_products = sorted(
        matched_scores.values(),
        key=lambda item: (-item["longevity_score"], item["title"].casefold(), item["product_id"]),
    )
    result: dict[str, Any] = {
        "status": "partial" if errors else "completed",
        "source": "official_meta_ad_library",
        "country": "DE",
        "search_terms": terms,
        "active_ads_checked": len(ads_by_id),
        "trend_ads": ranked_ads[:50],
        "matched_products": matched_products[:50],
        "queued_suggestions": suggestions[:50],
        "suggestion_count": len(suggestions),
        "errors": errors,
        "evidence_limit": "Ad longevity and public copy do not prove sales, profitability or actual product demand.",
        "campaign_writes_performed": False,
    }
    if store is not None:
        try:
            await store.record(_TREND_AUDIT_KIND, result)
            result["queue_status"] = "persisted_for_review"
        except (OSError, sqlite3.Error):
            result["queue_status"] = "audit_write_failed"
    else:
        result["queue_status"] = "audit_unavailable"
    _TREND_MEMORY_CACHE = (datetime.now(UTC), dict(result))
    return result



_TREND_SCORE_KEYS = (
    "trend_score", "trendScore", "score", "interest", "interestScore",
    "popularity", "popularityScore", "growth", "growthRate", "growthPercent",
)


def _trend_terms(products: list[dict[str, Any]], limit: int = 10) -> list[str]:
    """Build bounded German product queries, preferring concrete catalog titles."""
    terms: list[str] = []
    seen: set[str] = set()
    for product in products:
        title = re.sub(r"\s+", " ", str(product.get("title") or "")).strip()
        category = str(product.get("product_type") or "").strip()
        term = title[:80] if title else category[:80]
        key = term.casefold()
        if term and key not in seen:
            terms.append(term)
            seen.add(key)
        if len(terms) >= limit:
            break
    if not terms:
        terms = ["Wohnaccessoires", "Küche", "Haushalt", "Garten"]
    return terms


def _score_trend_record(row: dict[str, Any]) -> float | None:
    """Normalize common actor score shapes to 0-100; rising series score above baseline."""
    value: Any = next((row.get(key) for key in _TREND_SCORE_KEYS if row.get(key) is not None), None)
    if isinstance(value, list):
        value = value[-2:] if value else None
        if isinstance(value, list):
            try:
                previous, latest = float(value[0]), float(value[-1])
                return round(max(0.0, min(100.0, 50.0 + (latest - previous) * 2.0)), 2)
            except (TypeError, ValueError):
                value = None
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = float("nan")
    if number != number:
        series = row.get("values") or row.get("timelineData") or row.get("interest_over_time")
        if isinstance(series, list) and len(series) >= 2:
            points = []
            for item in series[-2:]:
                candidate = item.get("value") if isinstance(item, dict) else item
                if isinstance(candidate, list) and candidate:
                    candidate = candidate[0]
                try:
                    points.append(float(candidate))
                except (TypeError, ValueError):
                    return None
            number = 50.0 + (points[-1] - points[0]) * 2.0
        else:
            return None
    key = next((key for key in _TREND_SCORE_KEYS if row.get(key) is not None), "")
    if key.lower() in {"growth", "growthrate", "growthpercent"}:
        number = 50.0 + number / 2.0
    return round(max(0.0, min(100.0, number)), 2)


def _trend_label(row: dict[str, Any]) -> str:
    for key in ("keyword", "searchTerm", "search_term", "query", "productName", "product", "title", "name", "term"):
        value = row.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()[:200]
    return ""


def _match_trend_products(label: str, products: list[dict[str, Any]]) -> list[dict[str, Any]]:
    label_tokens = _tokens(label)
    normalized_label = re.sub(r"\s+", " ", label.casefold()).strip()
    matches = []
    for product in products:
        title = str(product.get("title") or "")
        category = str(product.get("product_type") or product.get("google_product_category") or "")
        combined = f"{title} {category}"
        overlap = len(label_tokens.intersection(_tokens(combined)))
        exact_query = bool(normalized_label and normalized_label in re.sub(r"\s+", " ", combined.casefold()))
        if exact_query or overlap >= 2:
            matches.append(product)
    return matches


async def _run_apify_actor(
    source: str, products: list[dict[str, Any]], env: dict[str, str]
) -> dict[str, Any]:
    """Run a configured read-only trend actor; actor-specific input is optional JSON."""
    if env.get("HOMESTRO_APIFY_ALLOW_PAID_RUNS", "false").strip().lower() != "true":
        return {"status": "skipped", "reason": "HOMESTRO_APIFY_PAID_RUNS_DISABLED", "matched_products": [], "signals": []}
    token = (env.get("APIFY_API_TOKEN") or "").strip()
    actor_id = (env.get(f"APIFY_{source.upper()}_TRENDS_ACTOR_ID") or "").strip()
    if not token:
        return {"status": "skipped", "reason": "APIFY_API_TOKEN_MISSING", "matched_products": [], "signals": []}
    if not actor_id:
        return {"status": "skipped", "reason": f"APIFY_{source.upper()}_TRENDS_ACTOR_ID_MISSING", "matched_products": [], "signals": []}
    terms = _trend_terms(products, _bounded_int(env, "PRODUCT_TRENDS_MAX_TERMS", 10, 20))
    input_name = f"APIFY_{source.upper()}_TRENDS_INPUT_JSON"
    try:
        actor_input = json.loads(env.get(input_name, "{}") or "{}")
        if not isinstance(actor_input, dict):
            raise ValueError
    except (TypeError, ValueError):
        return {"status": "partial", "reason": f"{input_name}_INVALID", "matched_products": [], "signals": []}
    defaults = (
        {"country": "DE", "countryCode": "DE", "category": "Home & Living", "searchTerms": terms, "keywords": terms}
        if source == "tiktok"
        else {"geo": "DE", "country": "DE", "keywords": terms, "searchTerms": terms, "timeRange": "today 3-m"}
    )
    defaults.update(actor_input)
    actor_path = quote(actor_id, safe="~")
    url = f"https://api.apify.com/v2/acts/{actor_path}/run-sync-get-dataset-items"
    errors: list[str] = []
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(45, connect=5), follow_redirects=False) as client:
            response = await client.post(url, params={"token": token, "clean": "true", "limit": "100"}, json=defaults)
            response.raise_for_status()
            rows = response.json()
        if not isinstance(rows, list):
            raise ValueError("invalid_dataset_shape")
    except httpx.HTTPStatusError as exc:
        errors.append(f"APIFY_HTTP_{exc.response.status_code}")
        return {"status": "partial", "reason": errors[0], "matched_products": [], "signals": []}
    except (httpx.HTTPError, ValueError, TypeError):
        return {"status": "partial", "reason": "APIFY_REQUEST_OR_RESPONSE_FAILED", "matched_products": [], "signals": []}
    except Exception:
        logger.warning("product_hunter_%s_trend_actor_failed", source, exc_info=True)
        return {"status": "partial", "reason": "APIFY_ACTOR_FAILED", "matched_products": [], "signals": []}

    signals: list[dict[str, Any]] = []
    scores: dict[str, dict[str, Any]] = {}
    product_by_id = {str(p.get("id")): p for p in products if str(p.get("id", "")).strip()}
    for row in rows[:100]:
        if not isinstance(row, dict):
            continue
        label = _trend_label(row)
        score = _score_trend_record(row)
        if score is None:
            continue
        matched = _match_trend_products(label, products)
        signal = {"label": label[:200], "score": score, "country": "DE", "source": source}
        signals.append({**signal, "matched_product_ids": [str(p.get("id")) for p in matched]})
        for product in matched:
            product_id = str(product.get("id"))
            current = scores.get(product_id)
            if current is None or score > current["score"]:
                scores[product_id] = {
                    "product_id": product_id,
                    "title": str(product.get("title", ""))[:200],
                    "score": score,
                    "signal_label": label[:200],
                }
    return {
        "status": "partial" if errors else "completed",
        "source": "tiktok_creative_center_ads" if source == "tiktok" else "google_trends",
        "country": "DE",
        "terms": terms,
        "signals_checked": len(rows),
        "signals": signals[:100],
        "matched_products": sorted(scores.values(), key=lambda x: (-x["score"], x["title"].casefold()))[:100],
        "errors": errors,
    }


async def _scan_tiktok_trends(products: list[dict[str, Any]], env: dict[str, str]) -> dict[str, Any]:
    return await _run_apify_actor("tiktok", products, env)


async def _scan_google_trends(products: list[dict[str, Any]], env: dict[str, str]) -> dict[str, Any]:
    return await _run_apify_actor("google", products, env)


async def _scan_all_trends(products: list[dict[str, Any]], env: dict[str, str]) -> dict[str, Any]:
    results: dict[str, Any] = {}
    for name, scanner in (
        ("meta", _scan_meta_trends),
        ("tiktok", _scan_tiktok_trends),
        ("google", _scan_google_trends),
    ):
        try:
            results[name] = await scanner(products, env)
        except Exception:
            logger.warning("product_hunter_%s_trend_scan_failed", name, exc_info=True)
            results[name] = {"status": "partial", "reason": f"{name.upper()}_TREND_SCAN_FAILED", "matched_products": []}
    return {
        "status": "partial" if any(item.get("status") == "partial" for item in results.values()) else "completed",
        "source": "multi_source_product_trends",
        "country": "DE",
        "active_ads_checked": results["meta"].get("active_ads_checked", 0),
        "matched_products": results["meta"].get("matched_products", []),
        "queued_suggestions": results["meta"].get("queued_suggestions", []),
        "suggestion_count": results["meta"].get("suggestion_count", 0),
        "sources": results,
    }


def _read_public_shopify_products_json() -> bytes:
    """Use Shopify's public published-products endpoint when an authenticated feed rejects access."""
    url = "https://homestro.de/products.json?limit=250"
    request = urllib.request.Request(
        url, headers={"Accept": "application/json", "User-Agent": "HomestroProductHunter/1.0"}
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            payload = response.read(10 * 1024 * 1024 + 1)
    except (urllib.error.URLError, TimeoutError) as exc:
        raise ValueError("PUBLIC_SHOPIFY_CATALOG_UNAVAILABLE") from exc
    if len(payload) > 10 * 1024 * 1024:
        raise ValueError("PUBLIC_SHOPIFY_CATALOG_TOO_LARGE")
    try:
        decoded = json.loads(payload)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("PUBLIC_SHOPIFY_CATALOG_INVALID_JSON") from exc
    rows = decoded.get("products") if isinstance(decoded, dict) else None
    if not isinstance(rows, list):
        raise ValueError("PUBLIC_SHOPIFY_CATALOG_MISSING_PRODUCTS")
    # Shopify's public products.json only lists Online Store-published products.
    rows = [
        row for row in rows
        if isinstance(row, dict)
        and (not row.get("status") or str(row.get("status")).upper() == "ACTIVE")
        and str(row.get("handle") or "").strip()
        and isinstance(row.get("variants"), list)
    ]
    return json.dumps({"products": rows}, ensure_ascii=False).encode("utf-8")


async def _read_feed(env: dict[str, str]) -> bytes:
    feed_path = env.get("PILOT_PRODUCT_FEED_PATH", "").strip()
    if feed_path:
        return Path(feed_path).read_bytes()

    feed_url = (
        env.get("PILOT_PRODUCT_FEED_URL", "").strip()
        or env.get("PILOT_FEED_URL", "").strip()
        or env.get("HOMESTRO_PRODUCT_FEED_URL", "").strip()
    )
    parsed = urlsplit(feed_url)
    if (parsed.scheme != "https" or parsed.hostname not in {
        "homestro.de", "www.homestro.de",
        "homestro-ai-api-fixed-current-production.up.railway.app",
    } or parsed.username or parsed.password or parsed.port not in {None, 443}):
        raise ValueError("PRODUCT_FEED_SOURCE_NOT_CONFIGURED")
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(20, connect=5), follow_redirects=False
    ) as client:
        response = await client.get(feed_url)
        if "authentication required" in response.text.casefold():
            logger.warning("product_hunter_authenticated_feed_rejected_using_public_shopify_catalog")
            return _read_public_shopify_products_json()
        response.raise_for_status()
        return response.content


def _read_verified_costs(env: dict[str, str]) -> dict[str, dict[str, str]]:
    database_path = Path(
        env.get("PILOT_PAYMENT_DB_PATH", "/data/adtech-pilot/payments.sqlite3")
    )
    if not database_path.is_file():
        raise FileNotFoundError("UNIT_COST_DATABASE_UNAVAILABLE")
    uri = database_path.resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(uri, uri=True) as db:
        rows = db.execute(
            "SELECT variant, amount, currency, observed_at FROM pilot_unit_costs"
        ).fetchall()
    return {
        str(variant): {
            "amount": str(amount),
            "currency": str(currency),
            "observed_at": str(observed_at),
        }
        for variant, amount, currency, observed_at in rows
    }


async def run_once(env: dict[str, str] | None = None) -> dict[str, Any]:
    """Read feed, collect optional DE trend signals, then select verified-cost candidates."""
    env = dict(os.environ if env is None else env)
    try:
        payload = await _read_feed(env)
    except (OSError, ValueError, httpx.HTTPError) as exc:
        trends = await _scan_all_trends([], env)
        result = {
            "status": "blocked",
            "reason": str(exc) if isinstance(exc, ValueError) else "PRODUCT_FEED_READ_FAILED",
            "products_checked": 0,
            "candidates": [],
            "competitor_trends": trends,
        }
        logger.info("product_hunter %s", json.dumps(result, separators=(",", ":")))
        return result

    report = ProductFeedManager().parse(payload)
    products = [product.model_dump(mode="json") for product in report.products]
    if not products:
        trends = await _scan_all_trends([], env)
        result = {
            "status": "blocked",
            "reason": "NO_VALID_FEED_PRODUCTS",
            "rejected_rows": report.rejected_rows,
            "candidates": [],
            "competitor_trends": trends,
        }
        logger.info("product_hunter %s", json.dumps(result, separators=(",", ":")))
        return result

    trends = await _scan_all_trends(products, env)
    try:
        costs = _read_verified_costs(env)
    except (OSError, sqlite3.Error):
        result = {
            "status": "blocked",
            "reason": "UNIT_COST_DATABASE_UNAVAILABLE",
            "products_checked": len(products),
            "rejected_rows": report.rejected_rows,
            "candidates": [],
            "competitor_trends": trends,
        }
        logger.info("product_hunter %s", json.dumps(result, separators=(",", ":")))
        return result

    candidates, selection = select_cost_candidates(products, costs, now=datetime.now(UTC))
    sources = trends.get("sources", {})
    score_by_id: dict[str, dict[str, float]] = {}
    for source in ("meta", "tiktok", "google"):
        for item in sources.get(source, {}).get("matched_products", []):
            if isinstance(item, dict):
                product_id = str(item.get("product_id", "")).strip()
                score_key = "longevity_score" if source == "meta" else "score"
                if product_id:
                    score_by_id.setdefault(product_id, {})[source] = float(item.get(score_key, 0) or 0)

    for candidate in candidates:
        scores = score_by_id.get(str(candidate.get("id", "")), {})
        if "meta" in scores:
            candidate["meta_trend_score"] = scores["meta"]
        if "tiktok" in scores:
            candidate["tiktok_trend_score"] = scores["tiktok"]
        if "google" in scores:
            candidate["google_trend_score"] = scores["google"]
        if scores:
            candidate["trend_priority_score"] = round(sum(scores.values()) / len(scores), 2)
    candidates.sort(key=lambda item: -float(item.get("trend_priority_score", 0)))
    limit = max(1, min(int(env.get("PILOT_HUNTER_LIMIT", "10")), 10))
    result = {
        "status": "selected" if candidates else "no_eligible_products",
        "source_format": report.source_format,
        "products_checked": len(products),
        "invalid_feed_rows": report.rejected_rows,
        "selection": selection,
        "candidates": candidates[:limit],
        "candidate_count_returned": min(len(candidates), limit),
        "competitor_trends": trends,
    }
    logger.info(
        "product_hunter %s",
        json.dumps(
            {
                "status": result["status"],
                "source_format": result["source_format"],
                "products_checked": result["products_checked"],
                "invalid_feed_rows": result["invalid_feed_rows"],
                "candidate_count_returned": result["candidate_count_returned"],
                "trend_source_status": {
                    name: value.get("status")
                    for name, value in sources.items()
                },
                "trend_signals": {
                    name: value.get("signals_checked", 0)
                    for name, value in sources.items()
                },
                "product_ids": [str(product["id"]) for product in result["candidates"]],
                "rejected_by_reason": selection["rejected_by_reason"],
            },
            separators=(",", ":"),
        ),
    )
    return result



def _proven_ebay_winner_index() -> dict[str, dict[str, Any]]:
    """Load the audited, explicit Shopify mapping for historical German eBay winners."""
    path = Path(__file__).with_name("proven_ebay_winners.json")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        logger.error("product_hunter_proven_ebay_winners_manifest_unavailable")
        return {}
    winners = data.get("winners") if isinstance(data, dict) else None
    index: dict[str, dict[str, Any]] = {}
    for winner in winners if isinstance(winners, list) else []:
        if not isinstance(winner, dict):
            continue
        for value in (winner.get("shopify_product_ids") or []) + (winner.get("shopify_handles") or []):
            key = str(value).strip()
            if key:
                index[key] = winner
    return index


def _rank_active_shopify_products(
    products: list[dict[str, Any]], trends: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    trend_rows = [row for row in trends if isinstance(row, dict)]
    winner_index = _proven_ebay_winner_index()
    ranked: list[dict[str, Any]] = []
    for raw in products:
        if not isinstance(raw, dict) or str(raw.get("status", "")).upper() != "ACTIVE":
            continue
        product_id = str(raw.get("id") or "").rsplit("/", 1)[-1]
        tags = raw.get("tags") or []
        if product_id in _MARKETING_BLOCKED_PRODUCT_IDS or any(
            str(tag).strip().casefold() in _MARKETING_BLOCKED_TAGS for tag in tags
        ):
            continue
        state_path = Path(os.getenv("HOMESTRO_PRODUCT_STATE_PATH", "/data/homestro-product-state.json"))
        if state_path.exists():
            try:
                local_state = json.loads(state_path.read_text(encoding="utf-8"))
                records = local_state if isinstance(local_state, list) else local_state.get("products", []) if isinstance(local_state, dict) else []
                row = next((item for item in records if isinstance(item, dict) and
                            str(item.get("id") or item.get("product_id") or "").rsplit("/", 1)[-1] == product_id), None)
                if row is None and isinstance(local_state, dict):
                    row = local_state.get(product_id)
                if isinstance(row, dict) and (row.get("rejected") is True or row.get("disabled") is True or
                        str(row.get("status") or "").casefold() in {"rejected", "disabled"}):
                    continue
            except (OSError, json.JSONDecodeError, AttributeError, TypeError):
                logger.error("product_hunter_local_product_state_unreadable")
                continue
        # onlineStoreUrl is populated by Shopify for products published to the
        # Online Store sales channel; drafts and unpublished active items stay out.
        if not str(raw.get("onlineStoreUrl") or "").strip():
            continue
        winner = winner_index.get(str(raw.get("id") or "")) or winner_index.get(str(raw.get("handle") or ""))
        variants = raw.get("variants") or []
        available = [v for v in variants if isinstance(v, dict) and v.get("availableForSale")]
        title = str(raw.get("title") or "").strip()
        handle = str(raw.get("handle") or "").strip()
        if not title or not handle:
            continue
        corpus = " ".join([title, str(raw.get("productType") or ""),
                           " ".join(str(t) for t in raw.get("tags") or [])]).casefold()
        matches = []
        for item in trend_rows:
            term = str(item.get("query") or item.get("title") or "").strip()
            tokens = [t for t in _tokens(term) if len(t) >= 3]
            overlap = sum(1 for token in tokens if token in corpus)
            if overlap:
                matches.append({"term": term[:100], "country": item.get("country"),
                                "overlap": overlap, "traffic": item.get("approxTraffic")})
        flagship = handle == "lenovo-erazer-xp6-bluetooth-in-ear-kopfhoerer-ipx5"
        # Historical winners get a priority bonus; every published active
        # Shopify product remains a rotation candidate even without an eBay map.
        winner_rank = int(winner.get("rank") or 0) if winner else 0
        winner_bonus = max(0, 2000 - winner_rank * 100) if winner else 0
        score = (2000 if flagship else winner_bonus) + sum(m["overlap"] * 25 for m in matches)
        ranked.append({"product": raw, "score": score, "trend_matches": matches[:5],
                       "available_variants": len(available),
                       "is_proven_ebay_winner": winner is not None,
                       "proven_ebay_units": int(winner.get("units") or 0) if winner else 0,
                       "proven_ebay_orders": int(winner.get("orders") or 0) if winner else 0,
                       "proven_ebay_rank": winner_rank})
    ranked.sort(key=lambda row: (-row["score"], str(row["product"].get("handle") or "")))
    return ranked


def select_from_shopify_catalog(
    products: list[dict[str, Any]], trends: list[dict[str, Any]]
) -> dict[str, Any]:
    """Return the strongest eligible active product without writing or selecting paid trends."""
    ranked = _rank_active_shopify_products(products, trends)
    if not ranked:
        return {"status": "blocked", "reason": "NO_ACTIVE_PUBLISHED_SHOPIFY_PRODUCTS",
                "product": None, "trend_source": "free_google_trends_rss_de_at"}
    first = ranked[0]
    return {"status": "selected", "product": first["product"], "score": first["score"],
            "trend_matches": first["trend_matches"], "candidate_count": len(ranked),
            "trend_source": "free_google_trends_rss_de_at"}


def _previously_published_ids(ledger_path: str | Path | None) -> set[str]:
    if not ledger_path:
        return set()
    try:
        ledger = json.loads(Path(ledger_path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return set()
    except (OSError, json.JSONDecodeError):
        logger.warning("product_hunter_existing_publish_ledger_unavailable")
        return set()
    if not isinstance(ledger, dict):
        return set()
    seen: set[str] = set()
    for key, channels in ledger.items():
        if not isinstance(channels, dict):
            continue
        if not any(isinstance(row, dict) and row.get("status") in {"published", "attempted"}
                   for row in channels.values()):
            continue
        product_id = str(key).split(":", 1)[1] if ":" in str(key) else str(key)
        if product_id.startswith("gid://shopify/Product/"):
            seen.add(product_id)
    return seen


def select_next_active_product(
    products: list[dict[str, Any]],
    trends: list[dict[str, Any]],
    history_path: str | Path = "/data/jarvis-published-products.json",
    *,
    existing_publish_ledger_path: str | Path | None = "/data/jarvis-unified-published.json",
    seed_published_product_ids: list[str] | None = None,
    allowed_handles: set[str] | None = None,
) -> dict[str, Any]:
    """Pick the next eligible catalog item in a durable round-robin rotation."""
    if allowed_handles is not None:
        products = [product for product in products
                    if product.get("handle") in allowed_handles
                    and str(product.get("status") or "ACTIVE").upper() == "ACTIVE"]
    ranked = _rank_active_shopify_products(products, trends)
    if not ranked:
        return {"status": "blocked", "reason": "NO_ACTIVE_PUBLISHED_SHOPIFY_PRODUCTS",
                "product": None, "trend_source": "free_google_trends_rss_de_at"}
    path = Path(history_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = path.with_suffix(path.suffix + ".lock")
    with lock_path.open("a", encoding="utf-8") as lock_file:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
        try:
            try:
                history = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
            except (OSError, ValueError):
                logger.warning("product_hunter_rotation_history_unreadable_treated_as_empty")
                history = []
            if not isinstance(history, list) or any(not isinstance(row, dict) for row in history):
                logger.warning("product_hunter_rotation_history_invalid_treated_as_empty")
                history = []
            if not history:
                seeds = set(seed_published_product_ids or [])
                seeds.update(_previously_published_ids(existing_publish_ledger_path))
                history.extend({
                    "product_id": product_id, "rotation_cycle": 1,
                    "selected_at": datetime.now(UTC).isoformat(),
                    "status": "previously_published", "source": "existing_publisher_ledger",
                } for product_id in sorted(seeds))
            cycle = max((int(row.get("rotation_cycle", 1)) for row in history), default=1)
            active_ids = {str(row["product"].get("id") or "") for row in ranked}
            seen = {str(row.get("product_id") or "") for row in history
                    if int(row.get("rotation_cycle", cycle)) == cycle}
            available = [row for row in ranked if str(row["product"].get("id") or "") not in seen]
            rotation_reset = False
            if not available:
                # Every active product has been visited: reset the persisted list to
                # empty so rotation restarts from the top of the catalog order.
                logger.info("product_hunter_rotation_exhausted_reset visited=%d active=%d",
                            len(seen), len(ranked))
                history = []
                cycle = 1
                rotation_reset = True
                available = ranked
                reset_tmp = path.with_suffix(path.suffix + ".tmp")
                reset_tmp.write_text("[]", encoding="utf-8")
                os.replace(reset_tmp, path)
            selected = available[0]
            product_id = str(selected["product"].get("id") or "")
            history.append({
                "product_id": product_id,
                "handle": str(selected["product"].get("handle") or ""),
                "title": str(selected["product"].get("title") or "")[:200],
                "rotation_cycle": cycle,
                "selected_at": datetime.now(UTC).isoformat(),
                "status": "selected",
            })
            if len(history) > 20000:
                history = history[-20000:]
            temporary = path.with_suffix(path.suffix + ".tmp")
            temporary.write_text(json.dumps(history, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(temporary, path)
        finally:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
    return {
        "status": "selected", "product": selected["product"], "score": selected["score"],
        "trend_matches": selected["trend_matches"], "candidate_count": len(ranked),
        "trend_source": "free_google_trends_rss_de_at",
        "rotation": {"cycle": cycle, "reset": rotation_reset, "remaining_in_cycle": max(0, len(active_ids - {str(row.get("product_id") or "") for row in history if int(row.get("rotation_cycle", cycle)) == cycle})),
                    "history_path": str(path)},
    }


def main() -> int:
    logging.basicConfig(
        level=os.getenv("PRODUCT_HUNTER_LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    result = asyncio.run(run_once())
    return 0 if result.get("status") in {"selected", "no_eligible_products"} else 1


if __name__ == "__main__":
    raise SystemExit(main())
