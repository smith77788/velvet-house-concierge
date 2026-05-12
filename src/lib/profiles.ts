import { supabase } from "@/integrations/supabase/client";

export type ProfileRow = {
  id: string;
  first_name: string;
  age: number;
  city: string;
  country: string;
  languages: string[];
  bio: string;
  short_intro: string;
  interests: string[];
  height_cm: number | null;
  availability: "available" | "limited" | "unavailable";
  travel_available: boolean;
  featured: boolean;
  hero_image_url: string | null;
  created_at: string;
};

export type PhotoRow = {
  id: string;
  profile_id: string;
  url: string;
  sort_order: number;
};

export async function fetchProfiles(opts?: {
  city?: string;
  language?: string;
  availability?: string;
  travel?: boolean;
  search?: string;
  featuredOnly?: boolean;
  limit?: number;
}): Promise<ProfileRow[]> {
  let q = supabase.from("profiles_listing").select("*").order("featured", { ascending: false }).order("created_at", { ascending: false });
  if (opts?.city && opts.city !== "all") q = q.eq("city", opts.city);
  if (opts?.availability && opts.availability !== "all") q = q.eq("availability", opts.availability as any);
  if (opts?.travel) q = q.eq("travel_available", true);
  if (opts?.featuredOnly) q = q.eq("featured", true);
  if (opts?.language && opts.language !== "all") q = q.contains("languages", [opts.language]);
  if (opts?.search) q = q.ilike("first_name", `%${opts.search}%`);
  if (opts?.limit) q = q.limit(opts.limit);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as ProfileRow[];
}

export async function fetchProfile(id: string): Promise<ProfileRow | null> {
  const { data, error } = await supabase.from("profiles_listing").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data as ProfileRow | null;
}

export async function fetchPhotos(profileId: string): Promise<PhotoRow[]> {
  const { data, error } = await supabase
    .from("profile_photos")
    .select("*")
    .eq("profile_id", profileId)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return (data ?? []) as PhotoRow[];
}
