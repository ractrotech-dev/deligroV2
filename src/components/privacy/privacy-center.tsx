import "server-only";
import Link from "next/link";
import type { Profile } from "@/lib/auth";
import { privacyRoleOf } from "@/lib/auth/privacy-api.server";
import { latestDeletionRequest, listRetentionPolicies, readConsents, type RetentionPolicy } from "@/lib/data-access/privacy";
import { AccountData } from "@/components/privacy/account-data";
import { ConsentSwitches } from "@/components/privacy/consent-switches";
import { PermissionList } from "@/components/privacy/permission-list";
import { consentHolds, consentsFor } from "@/lib/privacy/consent";
import { permissionsFor } from "@/lib/privacy/permissions";
import { keptFor } from "@/lib/privacy/retention-text";
import { dataSharingFor, ORDER_SHARING, PAYMENT_PRIVACY, PRIVACY_PROMISE } from "@/lib/privacy/sharing";
import type { PrivacyRole, Recipient } from "@/lib/privacy/types";

/**
 * Privacy & security, the same screen for every role: what may be asked and why, the
 * person's own choices, who receives what, how long it is kept, a copy of it, and closing
 * the account. The words come from the registry (lib/privacy), so this page and the
 * explanation shown before a permission can't say different things.
 *
 * A choice that can't be read is shown as off, which is also how the server treats it.
 */
export async function PrivacyCenter({
  profile,
  surface,
}: Readonly<{
  profile: Pick<Profile, "id" | "role">;
  /** The app this page is part of, when it isn't the account's own: a customer or an admin can also run a shop. */
  surface?: PrivacyRole;
}>) {
  const account = privacyRoleOf(profile.role) ?? "customer";
  const role = surface ?? account;
  const customer = role === "customer";
  const [consents, request, retention] = await Promise.all([
    readConsents(profile.id).catch(() => []),
    latestDeletionRequest(profile.id).catch(() => null),
    listRetentionPolicies().catch((): RetentionPolicy[] => []),
  ]);
  const choices = consentsFor(role)
    .filter((c) => c.inUse)
    .map(({ purpose, title, summary, detail, whenOff, version }) => ({
      purpose, title, summary, detail, whenOff, version,
      granted: consentHolds(purpose, consents.find((r) => r.purpose === purpose)),
    }));
  const unused = consentsFor(role).filter((c) => !c.inUse);
  const { people, companies } = dataSharingFor(role);

  return (
    <div className="space-y-6">
      <p className="px-1 text-sm leading-relaxed text-muted">{PRIVACY_PROMISE}</p>

      <Block title="Permissions">
        <PermissionList items={permissionsFor(role)} />
      </Block>

      {choices.length ? (
        <Block title="Your choices">
          <ConsentSwitches initial={choices} />
          {unused.map((c) => (
            <p key={c.purpose} className="mt-2 px-1 text-xs leading-relaxed text-muted">
              {c.title}: {c.summary}
            </p>
          ))}
        </Block>
      ) : null}

      <Block title="Who receives your information" note={customer ? ORDER_SHARING : undefined}>
        <Recipients title="People in the order" rows={people} />
        <Recipients title="Companies that work for Deligro" rows={companies} />
      </Block>

      {customer ? (
        <Block title="Payments">
          <p className="card p-4 text-[13px] leading-relaxed text-muted">{PAYMENT_PRIVACY}</p>
        </Block>
      ) : null}

      <Block title="How long we keep things">
        <RetentionRows rows={retention} />
      </Block>

      {account === "admin" ? null : (
        <Block title="Your information">
          <AccountData customer={customer} initial={request} />
        </Block>
      )}

      <p className="px-1 text-xs leading-relaxed text-muted">
        <Link href="/privacy" className="font-semibold text-accent">
          How Deligro uses information
        </Link>{" "}
        has the whole text for everyone who uses Deligro.
      </p>
    </div>
  );
}

function Block({ title, note, children }: Readonly<{ title: string; note?: string; children: React.ReactNode }>) {
  return (
    <section>
      <h2 className="mb-2 px-1 text-[15px] font-bold text-ink">{title}</h2>
      {note ? <p className="mb-2 px-1 text-[13px] leading-relaxed text-muted">{note}</p> : null}
      {children}
    </section>
  );
}

function Recipients({ title, rows }: Readonly<{ title: string; rows: Recipient[] }>) {
  if (!rows.length) return null;
  return (
    <details className="card mb-2">
      <summary className="min-h-12 cursor-pointer p-4 text-[15px] font-semibold">{title}</summary>
      <dl className="space-y-3 px-4 pb-4">
        {rows.map((r) => (
          <div key={r.id}>
            <dt className="text-sm font-semibold text-ink">{r.name}</dt>
            <dd className="text-[13px] leading-relaxed text-muted">
              {r.does}. Receives: {r.receives}.
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function RetentionRows({ rows }: Readonly<{ rows: RetentionPolicy[] }>) {
  if (!rows.length) {
    return <p className="card p-4 text-[13px] text-muted">This list can&apos;t be shown right now. Contact support to ask.</p>;
  }
  return (
    <dl className="card divide-y divide-line">
      {rows.map((r) => (
        <div key={r.key} className="p-4">
          <dt className="text-sm font-semibold text-ink">{r.label}</dt>
          <dd className="text-[13px] leading-relaxed text-muted">{keptFor(r)}</dd>
        </div>
      ))}
    </dl>
  );
}
