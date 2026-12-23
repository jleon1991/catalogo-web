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

const ProductDetail = lazy(() => import("./components/ProductDetail"));
const PrintView = lazy(() => import("./components/PrintView"));

function Store() {
  const catalog = useCatalog();
  const route = useRoute();
  const [sheet, setSheet] = useState(false);

  useEffect(() => { startCatalogSync(); requestImageHints(); startMetrics(getCatalogState); }, []);

  const ready = !!catalog.data && catalog.status !== "expired";
  useEffect(() => { if (ready) markProductsVisible(); }, [ready]);

  if (route.view === "print") {
    return ready ? <Suspense fallback={null}><PrintView catalog={catalog} /></Suspense> : <main className="wrap">{catalog.status === "loading" || catalog.status === "idle" ? <SkeletonGrid n={8} /> : <CatalogError onRetry={retryCatalog} />}</main>;
  }

  return (
    <>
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
    </>
  );
}

export default function App() {
  return (
    <CartProvider>
      <Store />
    </CartProvider>
  );
}
