export const API = (process.env.EXPO_PUBLIC_API_URL ?? "https://chat.morningtelos.com").replace(/\/+$/, "");
export const SUPABASE_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
export const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY ?? "";
