import { useEffect, useState } from "react";
import { waitForInitData } from "./telegram";

/** Mini App launch data, or "" on the website (the session cookie is used there). */
export function useChatAuth(): { initData: string; ready: boolean } {
  const [state, setState] = useState({ initData: "", ready: false });
  useEffect(() => {
    let alive = true;
    void waitForInitData(1500).then((initData) => alive && setState({ initData, ready: true }));
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

export const chatTime = (iso: string, locale: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString(locale === "ar" ? "ar" : locale === "en" ? "en-GB" : "ru-RU", {
    ...(today ? { hour: "2-digit", minute: "2-digit" } : { day: "2-digit", month: "2-digit" }),
  });
};
