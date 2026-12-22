import { recipientNames } from "@/lib/privacy/recipients";
import type { PermissionDefinition } from "@/lib/privacy/types";

/** Everything there is to know about one permission, in the order people ask it. */
export function DisclosurePoints({ item }: Readonly<{ item: PermissionDefinition }>) {
  const d = item.disclosure;
  const points: [string, string][] = [
    ["Why", d.why],
    ["What is collected", d.collected],
    ["When", d.when],
    ["Does it leave your device?", d.sent],
    ["Who receives it", recipientNames(d.recipients).join(", ") || "Nobody"],
    ["Where it is kept", d.stored],
    ["For how long", d.kept],
    ["Is it required?", item.optional ? `No, it is optional. ${d.ifDenied}` : `This feature needs it. ${d.ifDenied}`],
    ["What you can do instead", d.alternative],
    ["How to turn it off", d.revoke],
  ];
  return (
    <dl className="space-y-2.5">
      {points.map(([term, text]) => (
        <div key={term}>
          <dt className="text-xs font-bold text-ink">{term}</dt>
          <dd className="text-[13px] leading-relaxed text-muted">{text}</dd>
        </div>
      ))}
    </dl>
  );
}
