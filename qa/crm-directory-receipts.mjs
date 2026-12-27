// Synthetic mounted ClientsAdmin + real React Query, no production API, CSS,
// private client data or network. Run with PLAYWRIGHT_JS and CHROME_BIN.
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
const { PLAYWRIGHT_JS, CHROME_BIN } = process.env;
assert.ok(
  PLAYWRIGHT_JS && CHROME_BIN,
  "Provide local Playwright and Chromium via PLAYWRIGHT_JS and CHROME_BIN",
);
const { chromium: pw } = await import(PLAYWRIGHT_JS);
const root = fileURLToPath(new URL("..", import.meta.url));
const src = fs.readFileSync(root + "/src/components/admin/ClientsAdmin.tsx", "utf8");
const fns = src
  .match(/import \{([^{}]+)\} from "@\/lib\/crm.server";/s)[1]
  .split(",")
  .map((x) => x.trim())
  .filter((x) => x && !x.startsWith("type "));
const boot = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider,onlineManager} from '@tanstack/react-query';
import {ClientsAdmin} from './src/components/admin/ClientsAdmin';
const mode=new URLSearchParams(location.search).get('mode');
let readMode=mode==='paused'?'empty':mode; let pending=[];
const client={id:'synthetic-client',display_name:'Фиктивный клиент',first_name:'fixture',phones:[],tags:[],auto_tags:[],status:'new',temperature:'cold',botReachability:'unknown',unread:0,leads_total:0,leads_open:0,tasks_open:0,messages_total:0,stars_total:0};
window.calls=[]; window.writes=[];
window.read=({data})=>{window.calls.push(data.filter);if(readMode==='fail')return Promise.reject(Error('storage unavailable'));if(readMode==='hold')return new Promise((resolve,reject)=>pending.push({resolve,reject}));if(readMode==='one')return Promise.resolve({rows:[client],total:1});if(readMode==='invalid')return Promise.resolve({rows:[],total:null});if(readMode==='paginated'||readMode==='repaired'){if(!data.filter.offset)return Promise.resolve({rows:[client],total:2});return Promise.resolve({rows:readMode==='repaired'?[{...client,id:'synthetic-client-2',display_name:'Второй фиктивный клиент'}]:[],total:2});}return Promise.resolve({rows:[],total:0});};
const qc=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
window.configure=m=>{readMode=m;};window.refresh=()=>{void qc.invalidateQueries({queryKey:['crm-list']});};window.finish=m=>{const p=pending.splice(0);for(const x of p){if(m==='fail')x.reject(Error('fixture failure'));else x.resolve({rows:m==='one'?[client]:[],total:m==='one'?1:0});}};window.online=v=>onlineManager.setOnline(v);
if(mode==='paused')onlineManager.setOnline(false);
createRoot(document.getElementById('root')).render(<QueryClientProvider client={qc}><ClientsAdmin/></QueryClientProvider>);
`;
const mock = new Map([
  [
    "@/lib/crm.server",
    fns
      .map((n) =>
        n === "crmList"
          ? "export const crmList=(args)=>window.read(args)"
          : n === "crmOverview"
            ? "export const crmOverview=async()=>({total:0,unreadClients:0,withOpenLeads:0,newWeek:0,activeMonth:0,tags:[],sources:[],retentionDays:0})"
            : "export const " +
              n +
              '=(...args)=>{window.writes.push("' +
              n +
              '");return Promise.reject(new Error("unexpected"));}',
      )
      .join(";"),
  ],
  [
    "@/lib/admin.server",
    'export const adminSetLeadStatus=()=>{window.writes.push("adminSetLeadStatus");throw Error("unexpected");}',
  ],
  [
    "@/lib/telegram",
    'export const getInitData=()=>"fixture";export const haptic={tap(){},success(){},error(){}};export const confirmAction=async()=>false;export const openExternal=()=>{};export const useBackButton=()=>{};',
  ],
  ["@/lib/toast", "export const toast={error(){},success(){},info(){}};"],
  ["@/lib/i18n", 'export const useI18n=()=>({brand:"Fixture",t:x=>x});'],
  ["./VaultThread", "export const VaultThread=()=>null;"],
  ["./DealsPanel", "export const DealBox=()=>null;"],
  ["./ContactsTools", "export const CardVersions=()=>null; export const DuplicatePairs=()=>null;"],
  ["./admin-links", "export const ProfileName=()=>null;"],
]);
const bundle = await build({
  stdin: { contents: boot, resolveDir: root, loader: "tsx" },
  bundle: true,
  write: false,
  format: "iife",
  jsx: "automatic",
  absWorkingDir: root,
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "fixture",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => {
          if (mock.has(args.path)) return { path: args.path, namespace: "fixture" };
          if (args.path.startsWith("@/"))
            return b.resolve(root + "/src/" + args.path.slice(2), {
              kind: args.kind,
              resolveDir: root,
            });
        });
        b.onLoad({ filter: /.*/, namespace: "fixture" }, (a) => ({
          contents: mock.get(a.path),
          loader: "js",
        }));
      },
    },
  ],
});
const html =
  '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script>' +
  bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script") +
  "</script></body></html>";
const browser = await pw.launch({
  executablePath: CHROME_BIN,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
  headless: true,
});
const results = [];
try {
  for (const width of [320, 390]) {
    for (const initial of ["fail", "paused", "empty", "invalid"]) {
      const p = await browser.newPage({
        viewport: { width, height: 800 },
        isMobile: true,
        hasTouch: true,
      });
      const err = [],
        network = [];
      p.on("pageerror", (e) => err.push(e.message));
      await p.route("**/*", (r) => {
        if (r.request().url().startsWith("http://fixture.invalid/?"))
          return r.fulfill({ contentType: "text/html", body: html });
        network.push(r.request().url());
        return r.abort();
      });
      await p.goto("http://fixture.invalid/?mode=" + initial);
      await p.getByPlaceholder("Имя, @username, телефон, e-mail, ID, заметка…").waitFor();
      const expected =
        initial === "empty"
          ? /Найдено: 0/
          : initial === "paused"
            ? /Загрузка приостановлена/
            : /Список клиентов недоступен/;
      let outcome;
      try {
        await p.getByText(expected, { exact: false }).first().waitFor({ timeout: 2500 });
        outcome = "ok";
      } catch (e) {
        outcome = (await p.locator("#root").innerText()).slice(-350);
      }
      results.push({ width, initial, outcome });
      {
        assert.equal(outcome, "ok", initial + " " + width);
        const fakeEmpty = p.getByText(/Клиентов пока нет|Никого не нашлось/);
        assert.equal(await fakeEmpty.count(), initial === "empty" ? 1 : 0);
        if (initial === "paused") {
          assert.equal(await p.evaluate(() => window.calls.length), 0);
          await p.evaluate(() => window.online(true));
          await p.getByText("Найдено: 0", { exact: true }).waitFor();
          await fakeEmpty.waitFor();
        }
        if (initial === "empty") {
          await p.evaluate(() => {
            window.configure("hold");
            window.refresh();
          });
          await p.getByText(/Проверяем список/).waitFor();
          assert.equal(await fakeEmpty.count(), 0);
          await p.evaluate(() => {
            window.configure("fail");
            window.finish("fail");
          });
          await p.getByText(/Список клиентов недоступен/).waitFor();
          assert.equal(await fakeEmpty.count(), 0);
          await p.evaluate(() => window.configure("one"));
          await p.getByRole("button", { name: "Повторить" }).click();
          await p.getByText("Фиктивный клиент", { exact: true }).waitFor();
          await p.getByText("Найдено: 1", { exact: true }).waitFor();
          await p.getByRole("button", { name: "Выбрать", exact: true }).click();
          const selectAll = p.getByRole("button", { name: "Выбрать всех на экране" });
          await selectAll.click();
          await p.evaluate(() => {
            window.configure("hold");
            window.refresh();
          });
          await p.getByText(/Проверяем список/).waitFor();
          assert.ok(await selectAll.isDisabled());
          await p.evaluate(() => {
            window.configure("one");
            window.finish("one");
          });
          await p.getByText("Найдено: 1", { exact: true }).waitFor();
          assert.ok(await selectAll.isEnabled());
          assert.ok((await p.getByText(/Выбрано:/).innerText()).includes("1"));
          await p.getByRole("button", { name: "Готово", exact: true }).click();
          await p.evaluate(() => {
            window.configure("fail");
            window.refresh();
          });
          await p.getByText(/Список клиентов недоступен/).waitFor();
          await p.getByText("Фиктивный клиент", { exact: true }).waitFor();
          assert.equal(await p.getByText("Найдено: 1", { exact: true }).count(), 0);
          assert.equal(await fakeEmpty.count(), 0);
          // A malformed later page may not bring back "more" at the same offset.
          await p.evaluate(() => window.configure("paginated"));
          await p.getByRole("button", { name: "Повторить" }).click();
          await p.getByText("Найдено: 2", { exact: true }).waitFor();
          await p.getByRole("button", { name: "Показать ещё" }).click();
          await p.getByText(/Список клиентов недоступен/).waitFor();
          assert.ok(await p.getByRole("button", { name: "Показать ещё" }).isDisabled());
          await p.getByText("Фиктивный клиент", { exact: true }).waitFor();
          await p.evaluate(() => window.configure("repaired"));
          await p.getByRole("button", { name: "Повторить" }).click();
          await p.getByText("Найдено: 2", { exact: true }).waitFor();
          await p.getByRole("button", { name: "Показать ещё" }).click();
          await p.getByText("Второй фиктивный клиент", { exact: true }).waitFor();
          assert.deepEqual(
            await p.evaluate(() => window.calls.slice(-4).map((x) => x.offset)),
            [0, 1, 0, 1],
          );
          assert.equal(await p.getByRole("button", { name: "Показать ещё" }).count(), 0);
        }
        assert.deepEqual(err, []);
        assert.deepEqual(network, []);
        assert.deepEqual(await p.evaluate(() => window.writes), []);
      }
      await p.close();
    }
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(results, null, 2));
