/** Login is on when the Supabase project URL and publishable key are configured. */
export const supabaseUrl = () => process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
export const supabaseKey = () => process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";
export const authEnabled = () => !!(supabaseUrl() && supabaseKey());
