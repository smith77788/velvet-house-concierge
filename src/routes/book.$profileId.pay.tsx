import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { motion } from "framer-motion";
import { Apple, CreditCard, ShieldCheck, Lock } from "lucide-react";
import { z } from "zod";
import { markBookingPaid } from "@/lib/booking.functions";
import { toast } from "sonner";

export const Route = createFileRoute("/book/$profileId/pay")({
  validateSearch: (s: Record<string, unknown>) => z.object({ id: z.string() }).parse(s),
  component: PayPage,
});

function PayPage() {
  const { id } = Route.useSearch();
  const nav = useNavigate();
  const pay = useServerFn(markBookingPaid);
  const [method, setMethod] = useState<"card" | "apple" | "google">("card");
  const [processing, setProcessing] = useState(false);

  const handlePay = async () => {
    setProcessing(true);
    await new Promise((r) => setTimeout(r, 1500));
    const res = await pay({ data: { id } });
    setProcessing(false);
    if (!res.ok) { toast.error(res.error); return; }
    nav({ to: "/book/confirmed/$id", params: { id } });
  };

  return (
    <section className="pt-28 md:pt-32 pb-20 min-h-screen">
      <div className="container-luxe max-w-3xl">
        <div className="flex items-center gap-3 text-[10px] uppercase tracking-[0.3em] text-ivory/50 mb-4">
          <span className="text-gold">Шаг 1 ✓</span>
          <span className="w-8 h-px bg-gold/30" />
          <span className="text-gold">Шаг 2 — Оплата</span>
        </div>
        <h1 className="serif text-4xl md:text-5xl text-ivory">Оплата депозита</h1>
        <p className="mt-3 text-ivory/65">Выберите удобный способ. Платёж защищён.</p>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="mt-10 glass p-6 md:p-10">
          <div className="grid grid-cols-3 gap-2 mb-8">
            {[
              { id: "card", label: "Карта", icon: CreditCard },
              { id: "apple", label: "Apple Pay", icon: Apple },
              { id: "google", label: "Google Pay", icon: CreditCard },
            ].map((m) => (
              <button
                key={m.id}
                onClick={() => setMethod(m.id as any)}
                className={`p-4 border text-xs uppercase tracking-[0.2em] inline-flex flex-col items-center gap-2 transition-all ${
                  method === m.id ? "border-gold text-gold bg-gold/5" : "border-gold/20 text-ivory/70"
                }`}
              >
                <m.icon className="w-4 h-4" />
                {m.label}
              </button>
            ))}
          </div>

          {method === "card" && (
            <div className="space-y-4">
              <Field label="Номер карты"><input placeholder="4242 4242 4242 4242" className="w-full px-4 py-3 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold" /></Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Срок"><input placeholder="MM / YY" className="w-full px-4 py-3 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold" /></Field>
                <Field label="CVC"><input placeholder="123" className="w-full px-4 py-3 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold" /></Field>
              </div>
              <Field label="Имя владельца"><input placeholder="ANTON IVANOV" className="w-full px-4 py-3 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold uppercase tracking-wider" /></Field>
            </div>
          )}
          {method !== "card" && (
            <div className="text-center py-12 border border-dashed border-gold/30">
              <p className="text-ivory/70 text-sm">Нажмите кнопку ниже для оплаты через {method === "apple" ? "Apple Pay" : "Google Pay"}.</p>
            </div>
          )}

          <button
            onClick={handlePay}
            disabled={processing}
            className="mt-8 w-full py-4 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft disabled:opacity-60 shadow-gold-glow inline-flex items-center justify-center gap-3"
          >
            {processing ? "Обработка платежа…" : <><Lock className="w-4 h-4" /> Подтвердить оплату</>}
          </button>

          <div className="mt-6 flex items-center justify-center gap-6 text-[10px] uppercase tracking-[0.25em] text-ivory/40">
            <span className="inline-flex items-center gap-1.5"><ShieldCheck className="w-3 h-3" /> SSL 256-bit</span>
            <span>PCI DSS</span>
            <span>3D Secure</span>
          </div>
        </motion.div>

        <p className="mt-6 text-center text-[11px] text-ivory/40">
          Возникли вопросы? <Link to="/contact" className="text-gold underline">Связаться с консьержем</Link>
        </p>
      </div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="block text-[10px] uppercase tracking-[0.25em] text-gold mb-2">{label}</label>{children}</div>;
}
