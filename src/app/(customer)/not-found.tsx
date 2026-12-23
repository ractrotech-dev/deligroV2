import { NotFoundReporter } from "@/components/providers/not-found-reporter";
import { NotFoundMessage } from "@/components/shared/not-found-message";

/** A missing shop or order inside the customer site, which already draws the phone frame. */
export default function CustomerNotFound() {
  return (
    <div className="grid min-h-full place-items-center px-6 py-16 text-center">
      <NotFoundReporter />
      <NotFoundMessage />
    </div>
  );
}
