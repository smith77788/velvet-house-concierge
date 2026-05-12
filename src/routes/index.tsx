import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { motion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";
import { ArrowRight, Globe2, Lock, Sparkles, Crown } from "lucide-react";
import { fetchProfiles } from "@/lib/profiles";
import { ProfileCard } from "@/components/site/ProfileCard";
import { SectionTitle } from "@/components/site/SectionTitle";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Velvet House — Частное международное люкс-агентство" },
      { name: "description", content: "Дискретное премиальное сопровождение и светский консьерж-сервис для VIP-клиентов в Нидерландах и за рубежом." },
      { property: "og:title", content: "Velvet House" },
      { property: "og:description", content: "Private International Lifestyle Agency." },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Organization",
          name: "Velvet House",
          url: "https://velvethouse.com",
          description: "Международное люкс-агентство компаньонов и консьерж-сервиса.",
          areaServed: ["NL", "EU"],
        }),
      },
    ],
  }),
  component: HomePage,
});

function HomePage() {
  const heroRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const yBg = useTransform(scrollYProgress, [0, 1], ["0%", "30%"]);
  const opacityHero = useTransform(scrollYProgress, [0, 0.8], [1, 0]);

  const { data: featured } = useQuery({
    queryKey: ["profiles", "featured"],
    queryFn: () => fetchProfiles({ featuredOnly: true, limit: 6 }),
  });

  return (
    <>
      {/* HERO */}
      <section ref={heroRef} className="relative min-h-screen overflow-hidden noise">
        <motion.div style={{ y: yBg }} className="absolute inset-0">
          <div className="absolute inset-0 gradient-onyx" />
          <div
            className="absolute inset-0 opacity-40"
            style={{
              backgroundImage:
                "radial-gradient(ellipse at 30% 20%, oklch(0.78 0.11 85 / 0.18), transparent 55%), radial-gradient(ellipse at 75% 80%, oklch(0.78 0.11 85 / 0.1), transparent 55%)",
            }}
          />
        </motion.div>

        <motion.div style={{ opacity: opacityHero }} className="relative container-luxe min-h-screen flex flex-col justify-center pt-24">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
            className="max-w-4xl"
          >
            <div className="text-[11px] uppercase tracking-[0.4em] text-gold mb-8">
              — Private · International · Established Amsterdam
            </div>
            <h1 className="serif text-5xl md:text-7xl lg:text-8xl text-ivory leading-[0.95] text-balance">
              Частное международное
              <br />
              <em className="not-italic text-gold">люкс-агентство</em>
            </h1>
            <p className="mt-8 text-lg md:text-xl text-ivory/70 max-w-xl leading-relaxed">
              Дискретное премиальное сопровождение и светский консьерж-сервис
              для самых требовательных международных клиентов.
            </p>
            <div className="mt-12 flex flex-col sm:flex-row gap-3">
              <Link
                to="/profiles"
                className="group inline-flex items-center justify-center gap-3 px-8 py-4 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft transition-all duration-500 shadow-gold-glow"
              >
                Смотреть анкеты
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
              </Link>
              <Link
                to="/contact"
                className="inline-flex items-center justify-center gap-3 px-8 py-4 gold-border text-ivory text-xs uppercase tracking-[0.25em] hover:bg-ivory/5 transition-colors"
              >
                Частный запрос
              </Link>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 1.5, duration: 1 }}
            className="absolute bottom-8 left-1/2 -translate-x-1/2 text-[9px] uppercase tracking-[0.4em] text-ivory/40"
          >
            ↓ Прокрутить
          </motion.div>
        </motion.div>
      </section>

      {/* FEATURED PROFILES */}
      <section className="py-24 md:py-32">
        <div className="container-luxe">
          <div className="flex items-end justify-between gap-6 mb-12 md:mb-16">
            <SectionTitle eyebrow="Featured" title="Избранные анкеты" />
            <Link to="/profiles" className="hidden md:inline-flex text-[11px] uppercase tracking-[0.25em] text-gold gold-underline">
              Весь каталог →
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-8">
            {(featured ?? Array.from({ length: 6 })).slice(0, 6).map((p, i) =>
              p ? <ProfileCard key={(p as any).id} profile={p as any} index={i} /> : (
                <div key={i} className="aspect-[3/4] bg-card animate-pulse gold-border" />
              )
            )}
          </div>

          <div className="mt-12 text-center md:hidden">
            <Link to="/profiles" className="inline-flex text-xs uppercase tracking-[0.25em] text-gold gold-underline">
              Весь каталог →
            </Link>
          </div>
        </div>
      </section>

      {/* WHY VELVET HOUSE */}
      <section className="py-24 md:py-32 bg-gradient-to-b from-onyx to-card/40">
        <div className="container-luxe grid lg:grid-cols-12 gap-12 lg:gap-20">
          <div className="lg:col-span-5">
            <SectionTitle eyebrow="Why Velvet House" title="Безупречный стандарт сервиса с 2014 года.">
              Каждая встреча — результат ручного отбора, юридического соответствия
              и глубокого понимания этикета высшего общества.
            </SectionTitle>
          </div>
          <div className="lg:col-span-7 grid sm:grid-cols-2 gap-px bg-gold/15">
            {[
              { icon: Lock, title: "Абсолютная дискретность", desc: "NDA по умолчанию, защищённая переписка, отсутствие следов в открытых источниках." },
              { icon: Crown, title: "Ручной отбор", desc: "Менее 2% кандидаток проходят интервью, проверку и тренинг этикета." },
              { icon: Globe2, title: "Международное покрытие", desc: "Готовность сопровождения в любой точке Европы за 24 часа." },
              { icon: Sparkles, title: "Концертный сервис", desc: "Персональный консьерж 24/7 на каждом этапе бронирования и встречи." },
            ].map((item, i) => (
              <motion.div
                key={item.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.08 }}
                className="bg-card p-8 md:p-10"
              >
                <item.icon className="w-6 h-6 text-gold mb-6" strokeWidth={1.2} />
                <h3 className="serif text-2xl text-ivory mb-3">{item.title}</h3>
                <p className="text-sm text-ivory/60 leading-relaxed">{item.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* INTERNATIONAL COVERAGE */}
      <section className="py-24 md:py-32">
        <div className="container-luxe">
          <SectionTitle align="center" eyebrow="International Network" title="Покрытие в 18 странах Европы." />
          <div className="mt-16 flex flex-wrap justify-center gap-x-10 gap-y-6">
            {["Амстердам","Гаага","Роттердам","Утрехт","Париж","Лондон","Монако","Цюрих","Милан","Вена","Мюнхен","Брюссель","Барселона","Прага","Антверпен","Женева","Берлин","Люксембург"].map((city, i) => (
              <motion.span
                key={city}
                initial={{ opacity: 0, y: 10 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.03 }}
                className="serif text-xl md:text-2xl text-ivory/80 hover:text-gold transition-colors cursor-default"
              >
                {city}
              </motion.span>
            ))}
          </div>
        </div>
      </section>

      {/* TESTIMONIALS */}
      <section className="py-24 md:py-32 bg-card/30">
        <div className="container-luxe">
          <SectionTitle align="center" eyebrow="Voices" title="Что говорят клиенты." />
          <div className="mt-16 grid md:grid-cols-3 gap-8">
            {[
              { quote: "Уровень внимания к деталям, который я раньше встречал только в private banking.", who: "M. — Цюрих, Финансы" },
              { quote: "Полная конфиденциальность и блестящая компания на трёх европейских столицах за неделю.", who: "A. — Лондон, Tech" },
              { quote: "Velvet House — это не сервис, а тщательно выстроенный опыт.", who: "K. — Монако, Энергетика" },
            ].map((t, i) => (
              <motion.figure
                key={i}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="glass p-8 md:p-10"
              >
                <div className="text-gold serif text-5xl leading-none">"</div>
                <blockquote className="mt-2 serif text-xl text-ivory leading-snug">{t.quote}</blockquote>
                <figcaption className="mt-6 text-[11px] uppercase tracking-[0.25em] text-ivory/50">{t.who}</figcaption>
              </motion.figure>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-24 md:py-32">
        <div className="container-luxe grid md:grid-cols-12 gap-12">
          <div className="md:col-span-5">
            <SectionTitle eyebrow="FAQ" title="Частые вопросы." />
          </div>
          <div className="md:col-span-7">
            <Accordion type="single" collapsible className="w-full">
              {[
                { q: "Как организуется встреча?", a: "Вы выбираете анкету, оставляете запрос, согласовываете детали с консьержем и вносите депозит. Полная организация занимает от 24 часов." },
                { q: "Гарантирована ли конфиденциальность?", a: "Да. Мы работаем по соглашению о неразглашении, не храним лишних данных и используем защищённые каналы связи." },
                { q: "Возможны ли международные поездки?", a: "Да, большинство наших спутниц готовы к поездкам по Европе и за её пределы. Логистика согласовывается отдельно." },
                { q: "Как происходит оплата?", a: "Депозит вносится онлайн картой, Apple Pay или Google Pay. Остаток оплачивается на месте по согласованию." },
                { q: "Сайт работает легально?", a: "Velvet House — лицензированное агентство, зарегистрированное в KvK Нидерландов, действует в полном соответствии с местным законодательством." },
              ].map((item, i) => (
                <AccordionItem key={i} value={`q-${i}`} className="border-b border-gold/15">
                  <AccordionTrigger className="serif text-lg md:text-xl text-ivory hover:text-gold py-6 [&[data-state=open]]:text-gold">
                    {item.q}
                  </AccordionTrigger>
                  <AccordionContent className="text-ivory/65 text-sm md:text-base leading-relaxed pb-6">
                    {item.a}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </div>
      </section>
    </>
  );
}
