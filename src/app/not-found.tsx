import { NotFoundReporter } from "@/components/providers/not-found-reporter";
import { NotFoundMessage } from "@/components/shared/not-found-message";

/**
 * The app-wide 404, rendered whenever a page calls `notFound()` or a URL
 * matches nothing.
 *
 * Without this file Next serves its own default 404, which carries none of the
 * app's styling and renders full-bleed — so on desktop it breaks straight out
 * of the phone frame every other screen sits inside. The admin order and
 * customer detail screens both call `notFound()` for a missing or malformed id,
 * so this is a reachable page in normal operation, not only a typo'd URL.
 */
export default function NotFound() {
  return (
    <div className="device">
      <NotFoundReporter />
      <div className="app-shell customer-app">
        <div className="app-scroll no-scrollbar grid place-items-center px-6 py-16 text-center">
          <NotFoundMessage />
        </div>
      </div>
    </div>
  );
}
