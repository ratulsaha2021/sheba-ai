"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";

/**
 * Loads rows for a portal list and reloads them whenever the table changes in the database
 * (Supabase Realtime), so staff see new calls and bookings without refreshing the page.
 */
export function useLiveRows<T>(table: string, fetchRows: () => Promise<{ data: T[] | null; error: string | null }>) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const fetchRef = useRef(fetchRows);

  useEffect(() => {
    fetchRef.current = fetchRows;
  }, [fetchRows]);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const result = await fetchRef.current();
      if (cancelled) return;
      setError(result.error);
      if (result.data) setRows(result.data);
    };
    void refresh();
    const channel = supabaseBrowser()
      .channel(`portal-${table}`)
      .on("postgres_changes", { event: "*", schema: "public", table }, () => void refresh())
      .subscribe();
    return () => {
      cancelled = true;
      void supabaseBrowser().removeChannel(channel);
    };
  }, [table, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { rows, error, reload, setRows: setRows as Dispatch<SetStateAction<T[] | null>> };
}
