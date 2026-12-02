// PROTOTYPE — throwaway. Floating bottom bar that cycles UI prototype variants
// via the `?variant=` search param. Hidden outside dev builds.
//
// The variant is also remembered in localStorage, because sidebar NavLinks drop
// the query string and a layout-level prototype must survive navigation.
import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";

const STORAGE_KEY = "cadence-prototype-variant";

export function usePrototypeVariant(keys: string[]) {
  const [params] = useSearchParams();
  const fromUrl = params.get("variant");
  const [stored, setStored] = useState<string | null>(null);

  useEffect(() => {
    if (fromUrl && keys.includes(fromUrl)) {
      localStorage.setItem(STORAGE_KEY, fromUrl);
      setStored(fromUrl);
    } else {
      setStored(localStorage.getItem(STORAGE_KEY));
    }
  }, [fromUrl]);

  const v = fromUrl ?? stored;
  return v && keys.includes(v) ? v : keys[0];
}

export function PrototypeSwitcher({
  variants,
  current,
  extra,
}: {
  variants: { key: string; name: string }[];
  current: string;
  extra?: ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const i = Math.max(0, variants.findIndex((v) => v.key === current));

  function go(delta: number) {
    const next = variants[(i + delta + variants.length) % variants.length].key;
    localStorage.setItem(STORAGE_KEY, next);
    const p = new URLSearchParams(params);
    p.set("variant", next);
    setParams(p, { replace: true, preventScrollReset: true });
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "ArrowRight") go(1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!import.meta.env.DEV) return null;

  return (
    <div className="fixed bottom-4 left-1/2 z-[100] flex -translate-x-1/2 items-center gap-1 rounded-full bg-zinc-900 px-2 py-1.5 text-sm text-white shadow-2xl ring-1 ring-white/10">
      <button onClick={() => go(-1)} className="rounded-full p-1 hover:bg-white/15" title="Previous (←)">
        <ChevronLeft className="size-4" />
      </button>
      <span className="min-w-44 px-2 text-center font-mono text-xs">
        {variants[i].key} ({variants[i].name})
      </span>
      <button onClick={() => go(1)} className="rounded-full p-1 hover:bg-white/15" title="Next (→)">
        <ChevronRight className="size-4" />
      </button>
      {extra && <span className="ml-1 border-l border-white/20 pl-2">{extra}</span>}
    </div>
  );
}
