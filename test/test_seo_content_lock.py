"""Regression tests: the autonomous catalog repair must not overwrite existing copy."""
import unittest
from unittest.mock import patch

import brain_engine


class SEOContentLockTests(unittest.TestCase):
    def test_existing_title_and_description_are_preserved_and_locked(self):
        product = {
            "id": "gid://shopify/Product/123",
            "title": "Manuell optimierter deutscher Produkttitel",
            "descriptionHtml": "<p>Manuell geprüfter Verkaufstext.</p>",
            "productType": "Elektronik & Technik",
            "tags": ["approved"],
            "variants": {"nodes": []},
        }
        writes = []

        def graphql(query, variables, token, domain):
            return {"product": {"id": product["id"], "status": "ACTIVE", "tags": product["tags"]}}

        def rest_update(product_id, patch, token, domain):
            writes.append(dict(patch))
            return {"product": {"id": product_id, **patch}}

        with patch.object(brain_engine, "shopify_graphql", side_effect=graphql), patch.object(
            brain_engine, "shopify_rest_update_product", side_effect=rest_update
        ):
            result = brain_engine.fix_product(
                product, "test-token", "homestro.myshopify.com",
                pricing_config={"DE_SHIPPING_COST_UNDER_50_EUR": 6.99, "DE_FREE_SHIPPING_THRESHOLD_EUR": 50.0, "PAYMENT_FEE_PERCENT": 2.9, "PAYMENT_FEE_FIXED_EUR": 0.30, "MIN_NET_MARGIN_PERCENT": 20.0},
            )

        self.assertFalse(any("title" in row or "body_html" in row for row in writes))
        self.assertTrue(any("homestro-content-locked" in row.get("tags", "") for row in writes))
        self.assertEqual(product["title"], "Manuell optimierter deutscher Produkttitel")
        self.assertEqual(product["descriptionHtml"], "<p>Manuell geprüfter Verkaufstext.</p>")
        self.assertFalse(result["fix_errors"])

    def test_explicit_refresh_approval_is_consumed_and_lock_reapplied(self):
        product = {
            "id": "gid://shopify/Product/124",
            "title": "Alter™ Titel",
            "descriptionHtml": "<p>Erster geprüfter Satz mit ausreichend Inhalt.</p><p>Zweiter geprüfter Satz mit weiteren Informationen.</p><p>Dritter geprüfter Satz mit konkreten Details.</p>",
            "productType": "Elektronik & Technik",
            "tags": ["seo-refresh-approved"],
            "variants": {"nodes": []},
        }
        writes = []

        def graphql(query, variables, token, domain):
            return {"product": {"id": product["id"], "status": "ACTIVE", "tags": product["tags"]}}

        def rest_update(product_id, patch, token, domain):
            writes.append(dict(patch))
            return {"product": {"id": product_id, **patch}}

        with patch.object(brain_engine, "shopify_graphql", side_effect=graphql), patch.object(
            brain_engine, "shopify_rest_update_product", side_effect=rest_update
        ):
            brain_engine.fix_product(
                product, "test-token", "homestro.myshopify.com",
                pricing_config={"DE_SHIPPING_COST_UNDER_50_EUR": 6.99, "DE_FREE_SHIPPING_THRESHOLD_EUR": 50.0, "PAYMENT_FEE_PERCENT": 2.9, "PAYMENT_FEE_FIXED_EUR": 0.30, "MIN_NET_MARGIN_PERCENT": 20.0},
            )

        self.assertTrue(any("title" in row or "body_html" in row for row in writes))
        tag_write = next(row["tags"] for row in writes if "tags" in row)
        self.assertIn("homestro-content-locked", tag_write)
        self.assertNotIn("seo-refresh-approved", tag_write)


if __name__ == "__main__":
    unittest.main()
