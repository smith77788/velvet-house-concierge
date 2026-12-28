// Mounted generic manager notice + actual React/Sonner on synthetic data.
// No production API, Telegram, history, or external browser requests.
// Supply local PLAYWRIGHT_JS and CHROME_BIN; fixture mocks only auth/query/router.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const { PLAYWRIGHT_JS, CHROME_BIN } = process.env;
assert.ok(PLAYWRIGHT_JS && CHROME_BIN, "Provide local Playwright and Chromium");
const { chromium } = await import(PLAYWRIGHT_JS);
const root = fileURLToPath(new URL("..", import.meta.url));
const entry = `
import React from "react";
import {createRoot} from "react-dom/client";
import {Toaster} from "sonner";
import {ManagerMessageNotice} from "./src/components/site/ManagerMessageNotice";
const mode=new URLSearchParams(location.search).get("mode");
const secret="PRIVATE_SYNTHETIC_MESSAGE_NOT_FOR_TOAST";
window.fixture={
 auth:{ready:mode!=="not-ready",initData:"synthetic-proof"},
 query:{isSuccess:mode!=="error",isFetchedAfterMount:mode!=="cached"&&mode!=="recovered",isFetching:mode==="fetching",fetchStatus:mode==="fetching"?"fetching":mode==="paused"||mode==="paused-recovered"?"paused":"idle",
 data:{signedIn:mode!=="signed-out",dbReady:mode!=="unavailable",unread:1,
 lastMessage:{id:"99",direction:"out",delivered:mode==="delivered",text:"<b>"+secret+"</b>"}}},
 path:mode==="thread"||mode==="paused-recovered"?"/chats/manager":"/home",
 navigate:[],haptics:[],
};
const root=createRoot(document.getElementById("root"));
window.refreshNotice=()=>root.render(<><ManagerMessageNotice/><Toaster position="top-center"/></>);
window.refreshNotice();
`;
const mocks = new Map([
  ["@tanstack/react-router", "const navigate=x=>window.fixture.navigate.push(x);export const useNavigate=()=>navigate;export const useRouterState=()=>window.fixture.path"],
  ["@/lib/use-chat-auth", "export const useChatAuth=()=>window.fixture.auth"],
  ["@/lib/use-chat-unread", "export const useManagerChatSummary=()=>window.fixture.query"],
  ["@/lib/i18n", 'export const useI18n=()=>({locale:"ru"})'],
  ["@/lib/telegram", 'export const haptic={success:()=>window.fixture.haptics.push("success"),tap:()=>window.fixture.haptics.push("tap")}'],
]);
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: "tsx" },
  bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic",
  plugins:[{name:"synthetic-notice", setup(b){
    b.onResolve({filter:/^(?:@\/|@tanstack\/react-router$)/},args=>{
      if(mocks.has(args.path))return {path:args.path,namespace:"fixture"};
      if(args.path.startsWith("@/"))return b.resolve("./src/"+args.path.slice(2),{resolveDir:root,kind:args.kind});
    });
    b.onLoad({filter:/.*/,namespace:"fixture"},args=>({contents:mocks.get(args.path),loader:"js"}));
  }}],
});
const browser = await chromium.launch({executablePath:CHROME_BIN,args:["--no-sandbox","--disable-dev-shm-usage"]});
const html = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script src="/bundle.js"></script>';
const title = "Менеджер написал вам", secret = "PRIVATE_SYNTHETIC_MESSAGE_NOT_FOR_TOAST";
const errors = [], failures = [];
try {
  for(const width of [320,390]){
    for(const mode of ["good","cached","error","fetching","not-ready","signed-out","unavailable","thread","delivered","recovered","paused","paused-recovered"]){
      const page=await browser.newPage({viewport:{width,height:740},isMobile:true});
      page.on("pageerror",e=>errors.push(String(e)));
      await page.route("**/*",async route=>{
        const url=new URL(route.request().url());
        if(url.hostname==="notice.fixture.invalid"){
          if(url.pathname==="/")return route.fulfill({body:html,contentType:"text/html"});
          if(url.pathname==="/bundle.js")return route.fulfill({body:bundle.outputFiles[0].text,contentType:"application/javascript"});
        }
        errors.push("unexpected request");return route.abort();
      });
      try{
        await page.goto("https://notice.fixture.invalid/?mode="+mode);
        await page.waitForFunction(()=>Boolean(window.fixture));
        const notice=page.getByText(title,{exact:true});
        if(mode==="paused-recovered"){
          await page.evaluate(()=>{window.fixture.path="/home";window.refreshNotice()});
          await page.waitForTimeout(400);
          assert.equal(await notice.count(),0,"paused cache on route exit");
          await page.evaluate(()=>{window.fixture.query={...window.fixture.query,fetchStatus:"idle"};window.refreshNotice()});
        }
        if(mode==="recovered"){
          await page.waitForTimeout(400);
          assert.equal(await notice.count(),0,"cached notice");
          await page.evaluate(()=>{window.fixture.query={...window.fixture.query,isFetchedAfterMount:true};window.refreshNotice()});
        }
        if(mode==="good"||mode==="recovered"||mode==="paused-recovered"){
          await notice.waitFor({state:"visible",timeout:3000});
          assert.equal(await page.getByText(secret,{exact:true}).count(),0,"private excerpt exposed");
          if(mode==="recovered"||mode==="paused-recovered"){
            await page.evaluate(()=>{window.fixture.query={...window.fixture.query,isFetching:true,fetchStatus:"fetching"};window.refreshNotice()});
            await page.waitForTimeout(50);
            await page.evaluate(()=>{window.fixture.query={...window.fixture.query,isFetching:false,fetchStatus:"idle"};window.refreshNotice()});
            await page.waitForTimeout(150);
            assert.equal(await notice.count(),1,"duplicate notice");
          }
          await page.getByRole("button",{name:"Открыть",exact:true}).click();
          assert.deepEqual(await page.evaluate(()=>window.fixture.navigate),[{to:"/chats/$id",params:{id:"manager"}}]);
        }else{
          await page.waitForTimeout(400);
          assert.equal(await notice.count(),0,"unexpected notice");
          assert.equal(await page.getByText(secret,{exact:true}).count(),0,"private excerpt exposed");
          assert.deepEqual(await page.evaluate(()=>window.fixture.haptics),[]);
        }
      }catch(e){failures.push(width+"/"+mode+": "+e.message)}
      finally{await page.close()}
    }
  }
}finally{await browser.close()}
console.log("24 cases; failures",failures.length,failures);
assert.deepEqual(errors,[]);
assert.deepEqual(failures,[]);
