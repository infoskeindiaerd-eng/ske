-- ==============================================================================
-- SREE KRISHNA ENTERPRIZES (SKE INDIA)
-- SUPABASE DATABASE SCHEMA: PAGE VIEWS & VISITOR COUNTER
-- ==============================================================================
-- Run this SQL in your Supabase SQL Editor:
-- https://supabase.com/dashboard/project/_/sql
-- ==============================================================================

-- 1. Main counter table
CREATE TABLE IF NOT EXISTS public.page_views (
    id TEXT PRIMARY KEY,
    total_views BIGINT NOT NULL DEFAULT 18450,
    unique_visitors BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);

-- 2. Daily visitor tracking table for 24-hr deduplication
CREATE TABLE IF NOT EXISTS public.daily_visits (
    visitor_hash TEXT NOT NULL,
    visit_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    PRIMARY KEY (visitor_hash, visit_date)
);

-- Create index on visit_date for rapid aggregation
CREATE INDEX IF NOT EXISTS idx_daily_visits_date ON public.daily_visits(visit_date);

-- 3. Seed initial baseline record (18,450 views)
INSERT INTO public.page_views (id, total_views, unique_visitors)
VALUES ('ske_main', 18450, 0)
ON CONFLICT (id) DO NOTHING;

-- 4. Enable Row Level Security (RLS)
ALTER TABLE public.page_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_visits ENABLE ROW LEVEL SECURITY;

-- Allow public read of page_views (only read, cannot update directly)
CREATE POLICY "Allow public read-only access to page_views"
ON public.page_views FOR SELECT
TO anon, authenticated
USING (true);

-- 5. Race-Condition Safe Atomic Increment Function (RPC)
CREATE OR REPLACE FUNCTION public.increment_page_view(v_hash TEXT)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    is_new BOOLEAN := false;
    tot BIGINT;
    uniq BIGINT;
    today_count BIGINT;
BEGIN
    -- Check deduplication for today
    IF v_hash IS NOT NULL AND v_hash <> '' THEN
        INSERT INTO public.daily_visits (visitor_hash, visit_date)
        VALUES (v_hash, CURRENT_DATE)
        ON CONFLICT (visitor_hash, visit_date) DO NOTHING;

        IF FOUND THEN
            is_new := true;
        END IF;
    ELSE
        is_new := true;
    END IF;

    -- Atomic update with row lock
    IF is_new THEN
        UPDATE public.page_views
        SET total_views = total_views + 1,
            unique_visitors = unique_visitors + 1,
            updated_at = NOW()
        WHERE id = 'ske_main'
        RETURNING total_views, unique_visitors INTO tot, uniq;
    ELSE
        SELECT total_views, unique_visitors INTO tot, uniq
        FROM public.page_views
        WHERE id = 'ske_main';
    END IF;

    -- Count total unique visits recorded today
    SELECT COUNT(*) INTO today_count
    FROM public.daily_visits
    WHERE visit_date = CURRENT_DATE;

    RETURN json_build_object(
        'total_views', COALESCE(tot, 18450),
        'unique_visitors', COALESCE(uniq, 0),
        'today_views', COALESCE(today_count, 0),
        'is_new_visit', is_new
    );
END;
$$;

-- Grant execution permission to anon and authenticated users
GRANT EXECUTE ON FUNCTION public.increment_page_view(TEXT) TO anon, authenticated;
