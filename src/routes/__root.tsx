import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { Toaster } from "@/components/ui/sonner";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import { AgeGate } from "@/components/site/AgeGate";
import { CookieBanner } from "@/components/site/CookieBanner";
import { MobileStickyCTA } from "@/components/site/MobileStickyCTA";

import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-onyx">
      <div className="text-center max-w-md">
        <div className="serif text-7xl text-gold mb-2">404</div>
        <h2 className="serif text-2xl text-ivory mb-3">Страница не найдена</h2>
        <p className="text-sm text-ivory/60 mb-8">
          Запрошенная страница не существует или была перемещена.
        </p>
        <Link
          to="/"
          className="inline-flex items-center px-6 py-3 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft transition-colors"
        >
          На главную
        </Link>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-onyx">
      <div className="text-center max-w-md">
        <h1 className="serif text-3xl text-ivory mb-3">Что-то пошло не так</h1>
        <p className="text-sm text-ivory/60 mb-6">{error.message}</p>
        <div className="flex gap-3 justify-center">
          <button
            onClick={() => { router.invalidate(); reset(); }}
            className="px-6 py-3 bg-gold text-onyx text-xs uppercase tracking-[0.25em]"
          >
            Повторить
          </button>
          <a href="/" className="px-6 py-3 gold-border text-ivory text-xs uppercase tracking-[0.25em]">
            На главную
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Velvet House — Международное люкс-агентство компаньонов" },
      { name: "description", content: "Velvet House — частное международное агентство премиальных компаньонов и светского консьерж-сервиса. Конфиденциально, изысканно, безупречно." },
      { name: "theme-color", content: "#0A0A0A" },
      { property: "og:title", content: "Velvet House — Luxury Companion Agency" },
      { property: "og:description", content: "Дискретное премиальное сопровождение и консьерж-сервис для международных клиентов." },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "ru_RU" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600&family=Playfair+Display:wght@400;500;600;700&display=swap" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className="dark">
      <head>
        <HeadContent />
      </head>
      <body className="bg-onyx text-ivory">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const isAdmin = path.startsWith("/admin") || path.startsWith("/login");
  return (
    <QueryClientProvider client={queryClient}>
      {isAdmin ? (
        <Outlet />
      ) : (
        <>
          <Header />
          <main className="min-h-screen pb-24 md:pb-0">
            <Outlet />
          </main>
          <Footer />
          <MobileStickyCTA />
          <AgeGate />
          <CookieBanner />
        </>
      )}
      <Toaster />
    </QueryClientProvider>
  );
}
