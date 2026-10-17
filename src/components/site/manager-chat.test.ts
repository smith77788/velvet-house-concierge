import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { ManagerSummary } from "@/lib/manager-chat.server";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
    ...props
  }: {
    to: string;
    params?: { id: string };
    children: ReactNode;
  }) => createElement("a", { ...props, href: to.replace("$id", params?.id ?? "") }, children),
  useRouterState: () => "/chats",
}));
vi.mock("@/lib/telegram", () => ({ haptic: { tap: vi.fn(), select: vi.fn() } }));
vi.mock("@/lib/use-chat-auth", () => ({
  useChatAuth: () => ({ ready: true, initData: "signed" }),
  chatTime: () => "12:00",
}));
vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ locale: "ru", t: () => "Навигация" }) }));
vi.mock("@/lib/manager-chat.server", () => ({ getManagerChatSummary: vi.fn() }));
vi.mock("@/lib/model-chat.server", () => ({ appChatList: vi.fn() }));

const { ManagerChatCard } = await import("./ManagerChatCard");
const { TabBar } = await import("./TabBar");

const data: ManagerSummary = {
  signedIn: true,
  dbReady: true,
  unread: 2,
  lastMessage: {
    id: "9",
    direction: "out",
    text: "<b>Ответ менеджера</b>",
    media: null,
    created_at: "2026-10-17T10:00:00Z",
  },
};

describe("manager inbox row", () => {
  it("links to a separate thread and never embeds history or a composer", () => {
    const html = renderToStaticMarkup(createElement(ManagerChatCard, { data, locale: "ru" }));
    expect(html).toContain('href="/chats/manager"');
    expect(html).toContain("Ответ менеджера");
    expect(html).toContain("Непрочитанных сообщений: 2");
    expect(html).toContain("truncate");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<ul");
    expect(html).not.toContain("<b>Ответ");
  });
  it("caps the visual badge but preserves the accessible count", () => {
    const html = renderToStaticMarkup(
      createElement(ManagerChatCard, { data: { ...data, unread: 105 }, locale: "en" }),
    );
    expect(html).toContain("99+");
    expect(html).toContain("Unread messages: 105");
  });
  it("keeps an empty conversation openable without a false unread badge", () => {
    const html = renderToStaticMarkup(
      createElement(ManagerChatCard, {
        data: { ...data, unread: 0, lastMessage: null },
        locale: "ar",
      }),
    );
    expect(html).toContain('href="/chats/manager"');
    expect(html).not.toContain("tabular-nums");
  });
});

describe("global chats indicator", () => {
  it.each([
    [2, 3, 5],
    [0, 3, 3],
    [2, 0, 2],
    [0, 0, 0],
  ])("combines manager=%i and other=%i unread messages", (manager, other, total) => {
    const qc = new QueryClient();
    qc.setQueryData(["manager-chat-summary", "signed"], { ...data, unread: manager });
    qc.setQueryData(["app-chats"], { signedIn: true, chats: [{ unread: other }] });
    const html = renderToStaticMarkup(
      createElement(QueryClientProvider, { client: qc }, createElement(TabBar)),
    );
    if (total) expect(html).toContain(`aria-label="Чаты: ${total}"`);
    else expect(html).not.toContain("app-tab-badge");
    qc.clear();
  });
});
