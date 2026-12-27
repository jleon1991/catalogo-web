import React, { lazy, Suspense, useEffect, useState } from "react";
import CartProvider from "./cart/CartProvider";
import { CartDrawer, CartToast } from "./cart/CartUI";
import Header from "./components/Header";
import { BottomNav, CategoryNav, CategorySheet, Footer } from "./components/Chrome";
import { CatalogError, HomeView, ListingView, SkeletonGrid, StaleNotice } from "./components/Views";
import { getCatalogState, retryCatalog, startCatalogSync, useCatalog } from "./lib/catalogStore";
import { markProductsVisible, startMetrics } from "./lib/metrics";
import { rememberOpener } from "./lib/useDialog";
import { requestImageHints } from "./lib/imageHints";
import { useRoute } from "./lib/router";
import { ReferenceContext } from "./lib/referenceMode";
import { BRAND, waLink } from "./lib/brand";
import AnalyticsBridge from "./components/AnalyticsBridge";

const ProductDetail = lazy(() => import("./components/ProductDetail"));
const PrintView = lazy(() => import("./components/PrintView"));

function Store() {
  const catalog = useCatalog();
  const route = useRoute();
  const [sheet, setSheet] = useState(false);

  useEffect(() => { startCatalogSync(); requestImageHints(); startMetrics(getCatalogState); }, []);

  const ready = !!catalog.data && catalog.status !== "expired";
  useEffect(() => { if (ready) markProductsVisible(); }, [ready]);

  const reference = catalog.status === "reference";
  const empty = ready && catalog.data.items.length === 0;

  if (route.view === "print") {
    return ready ? <ReferenceContext.Provider value={reference}><Suspense fallback={null}><PrintView catalog={catalog} /></Suspense></ReferenceContext.Provider> : <main className="wrap">{catalog.status === "loading" || catalog.status === "idle" ? <SkeletonGrid n={8} /> : <CatalogError onRetry={retryCatalog} />}</main>;
  }

  return (
    <ReferenceContext.Provider value={reference}>
      <AnalyticsBridge catalog={catalog} />
      <a className="skip" href="#contenido">Saltar al contenido</a>
      <Header />
      <main id="contenido" className="wrap" tabIndex={-1}>
        {ready && <CategoryNav catalog={catalog} />}
        <StaleNotice catalog={catalog} />
        {!ready ? (
          catalog.status === "error" || catalog.status === "expired" ? (
            <CatalogError onRetry={retryCatalog} />
          ) : (
            <div style={{ paddingTop: 16 }}><SkeletonGrid /></div>
          )
        ) : empty ? (
          <div className="notice notice--info" role="status" data-testid="catalog-empty" style={{ marginTop: 16 }}>
            <span>Por el momento no hay productos disponibles en el catálogo. <a className="link-btn" href={waLink(`Hola, ${BRAND.name}. ¿Qué productos tienen disponibles?`)} target="_blank" rel="noreferrer">Escríbenos por WhatsApp</a></span>
          </div>
        ) : route.view === "list" ? (
          <ListingView catalog={catalog} />
        ) : (
          <HomeView catalog={catalog} />
        )}
      </main>
      <Footer catalog={ready ? catalog : null} />
      <BottomNav onCategories={() => { if (ready) { rememberOpener(); setSheet(true); } }} sheetOpen={sheet} />
      {sheet && ready && <CategorySheet catalog={catalog} onClose={() => setSheet(false)} />}
      {route.product > 0 && ready && (
        <Suspense fallback={null}>
          <ProductDetail key={route.product} id={route.product} catalog={catalog} />
        </Suspense>
      )}
      <CartDrawer />
      <CartToast />
    </ReferenceContext.Provider>
  );
}

export default function App() {
  return (
    <CartProvider>
      <Store />
    </CartProvider>
  );
}
