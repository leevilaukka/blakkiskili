// Barcodes: the same lookup as the bot's barcodeView (src/bot/menu/products.ts), and the products users add
// for codes nobody knows. The camera image never leaves the browser, which decodes it and sends
// only the number.

import { normalizeEan } from "../../lib/ean.ts";
import { customCatalogDrink, isCustomKind, type CatalogDrink } from "../../lib/servings.ts";
import { ABV_MAX, ABV_MIN, alkoKnows, cleanProductName, SIZE_MAX_L, SIZE_MIN_L, type CustomProduct, type SaveResult } from "../../services/customproducts.ts";
import type { Services } from "../../services/index.ts";
import { limitNotice, productReportNotice } from "../../bot/admin.ts";
import type { BarcodeResult, CustomProductRequest } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import type { AccountCtx, Api, Route, Routes, UserCtx } from "./context.ts";
import { user } from "./guards.ts";
import { toProduct } from "./views.ts";

type EanHandler = (c: UserCtx, ean: string) => Response | Promise<Response>;

/** A product's fields from a request body (`CustomProductRequest`), or the error to answer. */
export function productInput(data: Record<string, unknown> | null): CustomProductRequest | Response {
  if (!data) return fail(400, "bad_request");
  const { kind, name, sizeL, abv } = data;
  const kcal100 = data.kcal100 ?? null;
  if (typeof kind !== "string" || !isCustomKind(kind)) return fail(422, "invalid_kind");
  if (typeof name !== "string" || !cleanProductName(name)) return fail(422, "invalid_product_name");
  if (typeof sizeL !== "number" || !(sizeL >= SIZE_MIN_L && sizeL <= SIZE_MAX_L)) return fail(422, "invalid_size");
  if (typeof abv !== "number" || !(abv >= ABV_MIN && abv <= ABV_MAX)) return fail(422, "invalid_abv");
  if (kcal100 !== null && !(typeof kcal100 === "number" && kcal100 >= 0 && kcal100 < 1000)) return fail(422, "invalid_kcal");
  return { kind, name, sizeL, abv, kcal100 };
}

/** What a barcode is. */
export type EanMatch =
  | { status: "custom"; product: CustomProduct }
  | { status: "found"; productId: string; drink: CatalogDrink; from: "catalogue" | "alko" }
  | { status: "alcohol_free"; name: string }
  | { status: "gone" } // discontinued at Alko, but maybe still sold elsewhere
  | { status: "unknown" }
  | { status: "invalid" | "rate-limited" | "unavailable" };

/**
 * Looks a valid code up: Alkometriikka's catalogue first, then the products users have added here,
 * and only then the API Worker (which asks Alko). Hold the caller to `limits.barcode` before it.
 */
export async function matchEan({ products, barcodes, customProducts }: Services, ean: string): Promise<EanMatch> {
  const listed = products.productIdByEan(ean);
  let productId = listed ?? null;
  if (!productId) {
    const product = customProducts.get(ean);
    if (product) return { status: "custom", product };
    const hit = await barcodes.resolve(ean);
    if (!hit.ok) return { status: hit.reason };
    productId = hit.productId;
  }
  if (!productId) return { status: "unknown" };
  const drink = products.get(productId);
  if (drink) return { status: "found", productId, drink, from: listed !== undefined ? "catalogue" : "alko" };
  const skipped = products.notDrinkable(productId);
  return skipped ? { status: "alcohol_free", name: skipped.name } : { status: "gone" };
}

/** The answer when a product couldn't be saved; the admins hear of a limit reached. */
export function notSaved({ api: { services, opts }, user }: AccountCtx, reason: Extract<SaveResult, { ok: false }>["reason"]): Response {
  if (reason === "restricted") return fail(403, "products_restricted");
  if (reason === "not_allowed") return fail(403, "not_allowed");
  if (reason === "too_many" || reason === "full") {
    const notice = limitNotice(services, user.id, reason, opts.origin);
    if (notice) void opts.notifyAdmins?.(notice);
    return fail(409, reason === "full" ? "products_full" : "too_many_products");
  }
  return fail(422, "no_serving");
}

export function barcodeRoutes({ services, opts, limits }: Api): Routes {
  const { products, barcodes, customProducts } = services;

  /** A signed-in user, barcodes switched on, and :ean a valid code (UPC-A turned into EAN-13). */
  const withEan = (h: EanHandler): Route =>
    user((c) => {
      if (!barcodes.enabled && !products.enabled) return fail(404, "barcodes_off");
      const ean = normalizeEan(c.param("ean", /^\d{1,20}$/) ?? "");
      return ean ? h(c, ean) : fail(422, "invalid_barcode");
    });

  return {
    "/api/barcodes/:ean": { GET: withEan(lookup) },
    "/api/barcodes/:ean/product": { PUT: withEan(saveProduct), DELETE: withEan(deleteProduct) },
    "/api/barcodes/:ean/report": { POST: withEan(report) },
  };

  function foundCustom(product: CustomProduct, c: UserCtx): BarcodeResult {
    const { addedBy: _a, createdAt: _c, updatedAt: _u, ...data } = product;
    return {
      status: "found",
      ean: product.ean,
      product: toProduct(customCatalogDrink(product)),
      custom: { ...data, canEdit: customProducts.canEdit(product, c.user.id, c.admin) },
    };
  }

  async function lookup(c: UserCtx, ean: string) {
    if (limits.barcode.hit(c.user.id) !== "ok") return fail(429, "rate_limited");
    const count = (outcome: string) => services.stats.recordFeature("barcode", "web", outcome);
    const match = await matchEan(services, ean);
    switch (match.status) {
      case "custom":
        count("custom");
        return json(foundCustom(match.product, c));
      case "invalid":
        count("invalid");
        return fail(422, "invalid_barcode");
      case "rate-limited":
        count("rate_limited");
        return fail(429, "barcode_rate_limited");
      case "unavailable":
        count("unavailable");
        return fail(503, "barcode_unavailable");
      case "found":
        count(match.from);
        return json({ status: "found", ean, product: toProduct(match.drink), custom: null } satisfies BarcodeResult);
      case "alcohol_free":
        count("alcohol_free");
        return json({ status: "alcohol_free", ean, name: match.name } satisfies BarcodeResult);
      default:
        count(match.status);
        return json({ status: match.status, ean } satisfies BarcodeResult);
    }
  }

  async function saveProduct(c: UserCtx, ean: string) {
    const input = productInput(await c.body());
    if (input instanceof Response) return input;
    // The catalogue always wins, as in the bot.
    const alkoId = products.productIdByEan(ean);
    if (alkoId && products.get(alkoId)) return fail(409, "in_catalogue");
    // A new product would hide Alko's from everyone: only for codes the Worker doesn't know either.
    if (!customProducts.get(ean)) {
      if (limits.barcode.hit(c.user.id) !== "ok") return fail(429, "rate_limited");
      const known = await alkoKnows(ean, products, barcodes);
      if (known === "unavailable") return fail(503, "barcode_unavailable");
      if (known === "yes") return fail(409, "in_catalogue");
    }
    const r = customProducts.save({ ean, ...input }, c.user.id, c.admin);
    if (!r.ok) return notSaved(c, r.reason);
    if (r.created) console.log(`Custom barcode product added (web): ${r.product.ean} ${JSON.stringify(r.product.name)}`);
    return json(foundCustom(r.product, c), r.created ? 201 : 200);
  }

  function deleteProduct(c: UserCtx, ean: string) {
    const product = customProducts.get(ean);
    if (!product) return fail(404, "not_found");
    if (!customProducts.delete(ean, c.user.id, c.admin)) return fail(403, "not_allowed");
    console.log(`Custom barcode product deleted (web): ${product.ean} ${JSON.stringify(product.name)}`);
    return json({ ok: true });
  }

  async function report(c: UserCtx, ean: string) {
    const data = await c.body();
    if (!data) return fail(400, "bad_request");
    if (typeof data.message !== "string") return fail(422, "invalid_report");
    const r = customProducts.report(ean, c.user.id, data.message);
    if (!r.ok) {
      if (r.reason === "gone") return fail(404, "not_found");
      if (r.reason === "restricted") return fail(403, "reports_restricted");
      return r.reason === "invalid" ? fail(422, "invalid_report") : fail(429, "too_many_reports");
    }
    if (r.created) {
      console.log(`Custom barcode product reported (web): ${r.product.ean} ${JSON.stringify(r.product.name)}`);
      void opts.notifyAdmins?.(productReportNotice(r.product, r.message, opts.origin));
    }
    return json({ ok: true });
  }
}
