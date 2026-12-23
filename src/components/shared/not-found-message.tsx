import Link from "next/link";
import { SearchX } from "lucide-react";

/** The words of a missing page, for whatever frame it is shown in. */
export function NotFoundMessage() {
  return (
    <div>
      <span className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-surface-2 text-muted">
        <SearchX className="size-7" />
      </span>
      <h1 className="text-xl font-extrabold tracking-tight">
        Not found
      </h1>
      <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted">
        This page doesn&rsquo;t exist, or whatever it pointed at has been
        removed.
      </p>
      <Link
        href="/"
        className="press mt-5 inline-flex h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-[var(--on-accent)]"
      >
        Go home
      </Link>
    </div>
  );
}
