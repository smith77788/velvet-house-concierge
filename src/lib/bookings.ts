import { supabase } from "@/integrations/supabase/client";
import { z } from "zod";

export const bookingSchema = z.object({
  profile_id: z.string().uuid().nullable(),
  booking_date: z.string().min(1, "Укажите дату"),
  city: z.string().min(2, "Укажите город").max(80),
  duration_hours: z.number().int().min(1).max(72),
  language_pref: z.string().max(60).optional().nullable(),
  contact_method: z.enum(["whatsapp", "telegram", "email", "phone"]),
  contact_value: z.string().min(3, "Укажите контакт").max(120),
  notes: z.string().max(1000).optional().nullable(),
  deposit_amount: z.number().min(0),
});

export type BookingInput = z.infer<typeof bookingSchema>;

export async function createBooking(input: BookingInput) {
  const parsed = bookingSchema.parse(input);
  const { data, error } = await supabase
    .from("bookings")
    .insert(parsed)
    .select("id, reference_code")
    .single();
  if (error) throw error;
  return data;
}
