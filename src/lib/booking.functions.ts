import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const markBookingPaid = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => {
    const { data: row, error } = await supabaseAdmin
      .from("bookings")
      .update({ status: "paid" })
      .eq("id", data.id)
      .eq("status", "pending")
      .select("id, reference_code, status")
      .maybeSingle();
    if (error) {
      console.error("markBookingPaid:", error);
      return { ok: false as const, error: "Не удалось обновить заявку" };
    }
    if (!row) return { ok: false as const, error: "Заявка не найдена или уже оплачена" };
    return { ok: true as const, booking: row };
  });

export const getBookingPublic = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => {
    const { data: row, error } = await supabaseAdmin
      .from("bookings")
      .select("id, reference_code, status, booking_date, city, duration_hours, deposit_amount, contact_method, contact_value, profile_id")
      .eq("id", data.id)
      .maybeSingle();
    if (error) return { ok: false as const, error: error.message };
    if (!row) return { ok: false as const, error: "Не найдено" };
    return { ok: true as const, booking: row };
  });
