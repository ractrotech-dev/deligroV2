"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { shopAcceptWaitSeconds } from "@/lib/orders/accept-wait";
import { useFeature } from "@/components/features/features-provider";
import {
  Banknote,
  Check,
  ChevronDown,
  Clock,
  CreditCard,
  Bike,
  ExternalLink,
  HandPlatter,
  MapPin,
  Phone,
  Timer,
  User,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { VendorSegmentedTabs } from "@/components/vendor/vendor-page-header";
import { VendorOrderHistoryDialog } from "@/components/vendor/vendor-order-history-dialog";
import { RejectOrderDialog } from "@/components/vendor/reject-order-dialog";
import { AutoRefresh } from "@/components/shared/auto-refresh";
import { KitchenAlert } from "@/components/vendor/kitchen-alert";
import { RingSetup } from "@/components/notifications/ring-setup";
import { KitchenBusyControl } from "@/components/vendor/kitchen-busy-control";
import type { VendorPace } from "@/lib/data-access/vendor-restaurant";
import {
  VendorEmptyState,
  VendorHero,
  VendorKanbanColumn,
  VendorMetricCard,
  VendorPanel,
} from "@/components/vendor/vendor-ui";
import { formatINR } from "@/lib/utils/format";
import { cn } from "@/lib/utils/cn";
import { cashDue } from "@/lib/wallet/money";
import type { KitchenOrder } from "@/lib/roles-data";

type OrderTab = "new" | "prep" | "ready" | "cancelled" | "done";

function statusLabel(status: string) {
  if (status === "delivered") return "Delivered";
  if (status === "cancelled") return "Cancelled";
  if (status === "on_the_way") return "On the way";
  return status;
}

function orderTitle(order: KitchenOrder): string {
  if (order.lines.length === 0) return "Order";
  if (order.lines.length === 1) return order.lines[0].name;
  return `${order.lines[0].name} +${order.lines.length - 1} more`;
}

function orderDescription(order: KitchenOrder): string {
  const first = order.lines[0];
  if (first?.description) return first.description;
  const customer = order.customerProfile?.name ?? order.customer;
  return `${customer} · ${order.area}`;
}

const BADGE =
  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide";

/**
 * How this order is paid, in the two words a kitchen actually needs.
 *
 * The board had nothing here at all, which was survivable while every order was
 * cash and became dangerous the moment online payment shipped: the person
 * packing the bag and the rider taking it both have to know whether ₹420 is
 * still owed at the door, and neither had any way to find out.
 *
 * Renders nothing when `paymentMethod` is undefined — a database that predates
 * 0025 cannot answer the question, and inventing "CASH" for an order we cannot
 * classify is the exact failure that has a rider asking a prepaid customer to
 * pay twice. Silence is recoverable; a confident wrong answer is not.
 */
function PaymentBadge({ order }: { order: KitchenOrder }) {
  if (!order.paymentMethod) return null;

  if (order.paymentMethod === "cod") {
    const due = cashDue(order.total, order.pointsUsed);
    return (
      <span className={cn(BADGE, "bg-pop/25 text-ink")}>
        <Banknote className="size-3" />
        {due === 0 && (order.pointsUsed ?? 0) > 0 ? "Paid with points" : `Cash ${formatINR(due)}`}
      </span>
    );
  }

  if (order.paymentStatus === "paid") {
    return (
      <span className={cn(BADGE, "bg-green/15 text-green")}>
        <CreditCard className="size-3" />
        Paid online
      </span>
    );
  }

  if (order.paymentStatus === "refunded") {
    return (
      <span className={cn(BADGE, "bg-surface-2 text-muted")}>
        <CreditCard className="size-3" />
        Refunded
      </span>
    );
  }

  // Everything else — pending, failed, and deliberately also `authorized`,
  // which is Razorpay's captured-but-not-settled state. 0025 keeps it distinct
  // from `paid` so a manual-capture account never reads as settled, and this
  // badge honours that: not paid yet is not paid.
  return (
    <span className={cn(BADGE, "bg-red-500/10 text-red-500")}>
      <CreditCard className="size-3" />
      Online · unpaid
    </span>
  );
}

/**
 * The wall clock, as an external store.
 *
 * Elapsed time is the one thing on this board that changes without React being
 * told, so it is subscribed to rather than kept in state — and the server
 * snapshot being null is the point: the markup Node renders and the markup the
 * browser hydrates agree on "nothing here yet", and the figure appears on the
 * first tick afterwards. Reading Date.now() during render instead would make
 * "14 min" on the server and "15 min" in the browser a hydration error every
 * time the two land either side of a minute boundary.
 */
const CLOCK_TICK_MS = 20_000;
let clockNow = 0;

function subscribeToClock(onChange: () => void): () => void {
  clockNow = Date.now();
  const timer = window.setInterval(() => {
    clockNow = Date.now();
    onChange();
  }, CLOCK_TICK_MS);
  return () => window.clearInterval(timer);
}

function getClockNow(): number {
  return clockNow;
}

function getServerClockNow(): number {
  return 0;
}

/** Current time on the client, or null before the first subscription lands. */
function useClockNow(): number | null {
  const now = useSyncExternalStore(
    subscribeToClock,
    getClockNow,
    getServerClockNow
  );
  return now === 0 ? null : now;
}

/**
 * How long this order has been on the stove. Stated, not judged — this system
 * has no promised prep time, so the card reports what the clock says and leaves
 * "is that too long?" to the person who knows the kitchen.
 */
function KitchenTimer({ since }: { since?: string | null }) {
  const now = useClockNow();
  if (!since || now === null) return null;

  const startedAt = new Date(since).getTime();
  if (Number.isNaN(startedAt)) return null;
  const minutes = Math.max(0, Math.floor((now - startedAt) / 60_000));

  return (
    <span className="inline-flex items-center gap-1">
      <Timer className="size-3.5 shrink-0" />
      {minutes < 1 ? "just accepted" : `${minutes} min in kitchen`}
    </span>
  );
}

function ItemThumb({
  src,
  name,
  size = "md",
}: {
  src?: string | null;
  name: string;
  size?: "sm" | "md";
}) {
  const dim = size === "sm" ? "size-10" : "size-14";
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={name}
        className={cn(dim, "shrink-0 rounded-xl object-cover")}
      />
    );
  }
  return (
    <span
      className={cn(
        dim,
        "grid shrink-0 place-items-center rounded-xl bg-surface-2 text-muted"
      )}
    >
      <UtensilsCrossed className="size-5" />
    </span>
  );
}

function OrderCard({
  order,
  variant = "default",
  meta,
  children,
}: {
  order: KitchenOrder;
  variant?: "new" | "default";
  /** Extra line-of-facts for the header row, e.g. the in-kitchen clock. */
  meta?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(variant === "new");
  const first = order.lines[0];
  const title = orderTitle(order);
  const description = orderDescription(order);

  return (
    <article
      className={cn(
        "vendor-order-card overflow-hidden",
        variant === "new" && "vendor-order-card--new"
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="press flex w-full items-start gap-3 p-3 text-left sm:p-4"
      >
        <ItemThumb src={first?.imageUrl} name={title} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-data text-xs font-semibold text-muted">
              {order.code}
            </p>
            {variant === "new" ? (
              <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-bold uppercase text-accent">
                New
              </span>
            ) : null}
            <PaymentBadge order={order} />
          </div>
          <p className="mt-0.5 line-clamp-1 text-sm font-bold leading-snug">
            {title}
          </p>
          <p className="mt-0.5 line-clamp-2 text-xs text-muted">
            {description}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3.5 shrink-0" />
              {order.placedAt || order.placedAgo}
            </span>
            <span className="text-data font-bold text-ink">
              {formatINR(order.total)}
            </span>
            {meta}
          </div>
        </div>
        <ChevronDown
          className={cn(
            "mt-1 size-4 shrink-0 text-muted transition-transform",
            open && "rotate-180"
          )}
        />
      </button>

      {open ? (
        <div className="border-t border-line px-3 pb-3 sm:px-4 sm:pb-4">
          <div className="mt-3 flex gap-3 rounded-xl bg-surface-2 p-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent/15 text-sm font-bold text-accent">
              {order.customerProfile?.initials ??
                order.customer.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                <User className="size-3.5 text-muted" />
                {order.customerProfile?.name ?? order.customer}
              </p>
              {order.customerProfile?.phone ? (
                <a
                  href={`tel:${order.customerProfile.phone.replace(/\s/g, "")}`}
                  className="flex items-center gap-1.5 text-sm text-accent"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Phone className="size-3.5" />
                  {order.customerProfile.phone}
                </a>
              ) : null}
              <p className="flex items-start gap-1.5 text-xs text-muted">
                <MapPin className="mt-0.5 size-3.5 shrink-0" />
                {/* The label ("Home") alone doesn't say where to: the address
                    follows it while the order is live. */}
                <span className="line-clamp-3">
                  {order.area}
                  {order.deliveryLine ? `, ${order.deliveryLine}` : null}
                </span>
              </p>
            </div>
          </div>

          <ul className="mt-3 space-y-2">
            {order.lines.map((l, i) => (
              <li
                key={i}
                className="flex items-start gap-3 rounded-xl border border-line bg-surface-2/60 p-2.5"
              >
                <ItemThumb src={l.imageUrl} name={l.name} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold leading-snug">
                      <span className="text-data text-accent">{l.qty}×</span>{" "}
                      {l.name}
                    </p>
                    <span className="text-data shrink-0 text-sm font-bold">
                      {formatINR(l.price * l.qty)}
                    </span>
                  </div>
                  {l.addons?.length ? (
                    <p className="mt-0.5 text-xs font-semibold text-accent">
                      + {l.addons.join(", ")}
                    </p>
                  ) : null}
                  {l.description ? (
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted">
                      {l.description}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>

          {order.note ? (
            <p className="mt-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-muted">
              Note: {order.note}
            </p>
          ) : null}

          {children ? <div className="order-actions mt-3">{children}</div> : null}
        </div>
      ) : null}
    </article>
  );
}

/**
 * The customer's cancel window (owner's rule, 2026-12-21): Accept counts down
 * and opens when it ends. The server refuses an early Accept either way.
 *
 * The clock belongs to the card, so it starts when the order appears. Kept by
 * the list it stood still while nothing was waiting, and the next order opened
 * on "Accept in 70s". Capped at the window for a tablet whose clock is behind.
 */
function AcceptButton({
  createdAt,
  waitSeconds,
  busy,
  onAccept,
}: {
  createdAt?: string | null;
  waitSeconds?: number;
  busy: boolean;
  onAccept: () => void;
}) {
  const [now, setNow] = useState(() => new Date());
  const wait = createdAt
    ? Math.min(
        shopAcceptWaitSeconds({ createdAt, windowSeconds: waitSeconds, customerCanCancel: true, now }),
        waitSeconds ?? 20
      )
    : 0;
  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  return (
    <Button
      size="sm"
      className="w-full"
      disabled={busy || waiting}
      onClick={onAccept}
      title={waiting ? "The customer can still cancel. Accept opens when the time is up." : undefined}
    >
      <Check className="size-4" /> {waiting ? `Accept in ${wait}s` : "Accept"}
    </Button>
  );
}

function IncomingList({
  orders,
  busy,
  onPatch,
  acceptWaitSeconds,
}: {
  orders: KitchenOrder[];
  busy: string | null;
  onPatch: (o: KitchenOrder, s: "kitchen" | "ready" | "cancelled") => void;
  /** platform_settings.customer_cancel_seconds: the shop waits this long before Accept. */
  acceptWaitSeconds?: number;
}) {
  // Admin → Feature access; PATCH /api/orders/[id]/status refuses it too.
  const canReject = useFeature("vendor.reject_orders");
  if (orders.length === 0) {
    return (
      <VendorEmptyState
        title="All caught up"
        description="New orders will appear here the moment a customer places one."
      />
    );
  }
  return (
    <div className="space-y-3">
      {orders.map((o) => (
        <OrderCard key={o.id} order={o} variant="new">
          {canReject ? (
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              disabled={busy === o.id}
              onClick={() => onPatch(o, "cancelled")}
            >
              <X className="size-4" /> Reject
            </Button>
          ) : null}
          <AcceptButton
            createdAt={o.createdAt}
            waitSeconds={acceptWaitSeconds}
            busy={busy === o.id}
            onAccept={() => onPatch(o, "kitchen")}
          />
        </OrderCard>
      ))}
    </div>
  );
}

function PreparingList({
  orders,
}: {
  orders: KitchenOrder[];
}) {
  if (orders.length === 0) {
    return (
      <VendorEmptyState
        title="Kitchen clear"
        description="Accepted orders stay here while you cook."
      />
    );
  }
  return (
    <div className="space-y-3">
      {orders.map((o) => (
        <OrderCard
          key={o.id}
          order={o}
          meta={<KitchenTimer since={o.acceptedAt} />}
        />
      ))}
    </div>
  );
}

function ReadyList({
  orders,
  busy,
  onHandover,
}: {
  orders: KitchenOrder[];
  busy: string | null;
  onHandover: (o: KitchenOrder) => void;
}) {
  if (orders.length === 0) {
    return (
      <VendorEmptyState
        title="Nothing waiting"
        description="Accepted orders wait here for their rider."
      />
    );
  }
  return (
    <div className="space-y-3">
      {orders.map((o) => (
        <OrderCard key={o.id} order={o}>
          {/* Who is coming, and whether they have been. The kitchen had no way
              to know either: no rider name, and the card sat here until the
              order was delivered. */}
          {o.rider ? (
            <div
              className={cn(
                "col-span-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold text-ink",
                o.rider.stage === "picked_up"
                  ? "border-green/30 bg-green/10"
                  : "border-line bg-surface-2"
              )}
            >
              <Bike className="size-4 shrink-0" />
              <span className="min-w-0">
                {o.rider.stage === "picked_up"
                  ? `Picked up by ${o.rider.name} · on the way`
                  : o.rider.arrived
                    ? `${o.rider.name} is at the counter`
                    : `${o.rider.name} is coming to collect`}
              </span>
            </div>
          ) : (
            <p className="col-span-2 text-sm text-muted">
              Waiting for a rider
            </p>
          )}
          {/* The kitchen can confirm the handover itself, which records the
              pickup for the rider. Only while a rider holds the order and has
              not collected it. */}
          {o.rider && o.rider.stage === "assigned" ? (
            <Button
              size="sm"
              className="col-span-2 w-full"
              disabled={busy === o.id}
              onClick={() => onHandover(o)}
            >
              <HandPlatter className="size-4" /> Handed to rider
            </Button>
          ) : null}
        </OrderCard>
      ))}
    </div>
  );
}

function HistoryOrderCard({
  order,
  statusTone,
}: {
  order: KitchenOrder;
  statusTone: "cancelled" | "done";
}) {
  const [open, setOpen] = useState(false);
  const first = order.lines[0];
  const title = orderTitle(order);
  const description =
    first?.description?.trim() ||
    `${order.customerProfile?.name ?? order.customer} · ${order.area}`;

  return (
    <article className="vendor-order-card flex h-full flex-col overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="press flex w-full items-start gap-3 p-3 text-left"
      >
        <ItemThumb src={first?.imageUrl} name={title} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-data text-xs font-semibold text-muted">
              {order.code}
            </span>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[11px] font-bold uppercase",
                statusTone === "cancelled"
                  ? "bg-red-500/10 text-red-500"
                  : "bg-green/15 text-green"
              )}
            >
              {statusTone === "cancelled"
                ? "Cancelled"
                : statusLabel(order.status ?? "delivered")}
            </span>
            {/* Also here, not just on the live board: "was this one paid?" is
                the first question asked of a cancelled order. */}
            <PaymentBadge order={order} />
          </div>
          <p className="mt-1 line-clamp-1 text-sm font-bold leading-snug">
            {title}
          </p>
          <p className="mt-0.5 line-clamp-2 text-xs text-muted">
            {description}
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-xs text-muted">
              <Clock className="size-3.5 shrink-0" />
              {order.placedAt || order.placedAgo}
            </span>
            <span className="text-data text-sm font-bold">
              {formatINR(order.total)}
            </span>
          </div>
        </div>
        <ChevronDown
          className={cn(
            "mt-1 size-4 shrink-0 text-muted transition-transform",
            open && "rotate-180"
          )}
        />
      </button>

      {open ? (
        <div className="border-t border-line px-3 pb-3">
          <div className="mt-3 flex gap-3 rounded-xl bg-surface-2 p-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent/15 text-sm font-bold text-accent">
              {order.customerProfile?.initials ??
                order.customer.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                <User className="size-3.5 text-muted" />
                {order.customerProfile?.name ?? order.customer}
              </p>
              {order.customerProfile?.phone ? (
                <a
                  href={`tel:${order.customerProfile.phone.replace(/\s/g, "")}`}
                  className="flex items-center gap-1.5 text-sm text-accent"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Phone className="size-3.5" />
                  {order.customerProfile.phone}
                </a>
              ) : null}
              <p className="flex items-start gap-1.5 text-xs text-muted">
                <MapPin className="mt-0.5 size-3.5 shrink-0" />
                <span className="line-clamp-2">{order.area}</span>
              </p>
            </div>
          </div>

          <ul className="mt-3 space-y-2">
            {order.lines.map((l, i) => (
              <li
                key={i}
                className="flex items-start gap-3 rounded-xl border border-line bg-surface-2/60 p-2.5"
              >
                <ItemThumb src={l.imageUrl} name={l.name} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold leading-snug">
                      <span className="text-data text-accent">{l.qty}×</span>{" "}
                      {l.name}
                    </p>
                    <span className="text-data shrink-0 text-sm font-bold">
                      {formatINR(l.price * l.qty)}
                    </span>
                  </div>
                  {l.addons?.length ? (
                    <p className="mt-0.5 text-xs font-semibold text-accent">
                      + {l.addons.join(", ")}
                    </p>
                  ) : null}
                  {l.description ? (
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted">
                      {l.description}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}

function HistoryList({
  orders,
  empty,
  statusTone,
  onViewAll,
}: {
  orders: KitchenOrder[];
  empty: string;
  statusTone: "cancelled" | "done";
  onViewAll?: () => void;
}) {
  if (orders.length === 0) {
    return (
      <div className="space-y-3">
        <VendorEmptyState title="Nothing here yet" description={empty} />
        {onViewAll ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            onClick={onViewAll}
          >
            <ExternalLink className="size-4" /> View full history
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {orders.map((o) => (
          <HistoryOrderCard key={o.id} order={o} statusTone={statusTone} />
        ))}
      </div>
      {onViewAll ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          onClick={onViewAll}
        >
          <ExternalLink className="size-4" /> View all
        </Button>
      ) : null}
    </div>
  );
}

export function VendorOrdersBoard({
  initialIncoming,
  initialPreparing,
  initialReady = [],
  initialRecent = [],
  initialCancelled = [],
  completedTotal,
  cancelledTotal,
  live,
  restaurantName,
  pace,
  alertSoundPreset = "chime",
  alertSoundUrl = null,
  acceptWaitSeconds,
}: {
  initialIncoming: KitchenOrder[];
  initialPreparing: KitchenOrder[];
  initialReady?: KitchenOrder[];
  initialRecent?: KitchenOrder[];
  initialCancelled?: KitchenOrder[];
  /** All of the shop's, where the two lists above hold only the newest few. */
  completedTotal?: number;
  cancelledTotal?: number;
  live: boolean;
  restaurantName?: string;
  /** Absent in demo mode, unsupported before migration 0036. */
  pace?: VendorPace;
  /** From platform_settings (0044) — same sound for every vendor. */
  alertSoundPreset?: string;
  alertSoundUrl?: string | null;
  /** platform_settings.customer_cancel_seconds (default 20). */
  acceptWaitSeconds?: number;
}) {
  const [incoming, setIncoming] = useState(initialIncoming);
  const [preparing, setPreparing] = useState(initialPreparing);
  const [ready, setReady] = useState(initialReady);
  const [recent, setRecent] = useState(initialRecent);
  const [cancelled, setCancelled] = useState(initialCancelled);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<OrderTab>("new");
  const canBusy = useFeature("vendor.busy_mode");
  const [historyDialog, setHistoryDialog] = useState<
    null | "cancelled" | "completed"
  >(null);
  /** The order the reason dialog is open for, if any. */
  const [rejecting, setRejecting] = useState<KitchenOrder | null>(null);

  // When auto-refresh pulls fresh server data, adopt it as the source of truth
  // — every column, Ready included.
  //
  // Ready used to be excluded ("keeping the local ready tally"), which meant it
  // never heard from the server again: a rider taking the bag, or the order
  // being delivered, left the card sitting in Ready until the page was
  // reloaded. The 28 Sept live test watched it stay there for the whole ride.
  //
  // Done during render, not in an effect: an effect would paint one frame of the
  // stale board before correcting itself, and a kitchen screen showing an order
  // that's already gone — even for a frame — is exactly the bug worth avoiding.
  const [adopted, setAdopted] = useState({
    initialIncoming,
    initialPreparing,
    initialReady,
    initialRecent,
    initialCancelled,
  });
  if (
    live &&
    (adopted.initialIncoming !== initialIncoming ||
      adopted.initialPreparing !== initialPreparing ||
      adopted.initialReady !== initialReady ||
      adopted.initialRecent !== initialRecent ||
      adopted.initialCancelled !== initialCancelled)
  ) {
    setAdopted({
      initialIncoming,
      initialPreparing,
      initialReady,
      initialRecent,
      initialCancelled,
    });
    setIncoming(initialIncoming);
    setPreparing(initialPreparing);
    setReady(initialReady);
    setRecent(initialRecent);
    setCancelled(initialCancelled);
  }

  /**
   * Accept and Ready go straight through. Rejecting opens the reason dialog
   * instead of a `window.confirm`, because the confirm asked a question whose
   * answer nobody kept — and the customer is the one who then has to guess why
   * their order disappeared.
   */
  function patchStatus(
    order: KitchenOrder,
    status: "kitchen" | "ready" | "cancelled"
  ) {
    if (status === "cancelled") {
      setRejecting(order);
      return;
    }
    void applyStatus(order, status);
  }

  async function applyStatus(
    order: KitchenOrder,
    status: "kitchen" | "ready" | "cancelled",
    reason?: string
  ) {
    if (!live) {
      if (status === "kitchen") acceptLocal(order);
      else if (status === "cancelled") rejectLocal(order);
      else readyLocal(order);
      return;
    }

    setBusy(order.id);
    setActionError(null);

    // Move the card now and put it back if the server says no. Accept and
    // Ready used to wait for the whole round trip before anything moved on the
    // kitchen's own screen — 6.6 s for an Accept in the live test — which on a
    // busy pass reads as "didn't register" and gets tapped again.
    const snapshot = { incoming, preparing, ready, cancelled };
    const restore = () => {
      setIncoming(snapshot.incoming);
      setPreparing(snapshot.preparing);
      setReady(snapshot.ready);
      setCancelled(snapshot.cancelled);
    };
    if (status === "kitchen") acceptLocal(order);
    else if (status === "cancelled") rejectLocal(order);
    else readyLocal(order);

    try {
      const res = await fetch(`/api/orders/${order.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reason ? { status, reason } : { status }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        restore();
        setActionError(
          body?.error === "invalid_transition"
            ? "That status change is no longer valid. Refreshing…"
            : (body?.error === "cash_rule_blocked" || body?.error === "accept_too_early") && body.message
              ? body.message
              : "Could not update order. Try again."
        );
        return;
      }
    } catch {
      restore();
      setActionError(
        "Network error. Check your connection."
      );
    } finally {
      setBusy(null);
    }
  }

  /**
   * "Handed to rider": the kitchen confirms the pickup itself. The card moves
   * to "on the way" now and goes back if the server says no, like Accept.
   */
  async function handover(order: KitchenOrder) {
    const handed = (o: KitchenOrder): KitchenOrder =>
      o.id === order.id && o.rider
        ? { ...o, status: "on_the_way", rider: { ...o.rider, stage: "picked_up" } }
        : o;
    if (!live) {
      setReady((prev) => prev.map(handed));
      return;
    }
    setBusy(order.id);
    setActionError(null);
    const snapshot = ready;
    setReady((prev) => prev.map(handed));
    try {
      const res = await fetch(`/api/vendor/orders/${order.id}/handover`, {
        method: "POST",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setReady(snapshot);
        setActionError(
          body?.error === "no_rider"
            ? "No rider has taken this order yet."
            : body?.error === "bad_state"
              ? "This order can no longer be handed over. Refreshing…"
              : "Could not confirm the handover. Try again."
        );
      }
    } catch {
      setReady(snapshot);
      setActionError("Network error. Check your connection.");
    } finally {
      setBusy(null);
    }
  }

  function acceptLocal(o: KitchenOrder) {
    setIncoming((prev) => prev.filter((x) => x.id !== o.id));
    // Accept moves the order straight on to `ready` on the server (there is no
    // "Mark ready" step any more), so the card goes to Ready, where the rider
    // and the handover show. `acceptedAt` is left for the next refresh to fill
    // from the database's own stamp.
    setReady((prev) => [{ ...o, status: "ready" }, ...prev]);
    setMobileTab("ready");
  }
  function rejectLocal(o: KitchenOrder) {
    setIncoming((prev) => prev.filter((x) => x.id !== o.id));
    setPreparing((prev) => prev.filter((x) => x.id !== o.id));
    setReady((prev) => prev.filter((x) => x.id !== o.id));
    setCancelled((prev) => [{ ...o, status: "cancelled" }, ...prev]);
    setMobileTab("cancelled");
  }
  function readyLocal(o: KitchenOrder) {
    setPreparing((prev) => prev.filter((x) => x.id !== o.id));
    setReady((prev) => [{ ...o, status: "ready" }, ...prev]);
    setMobileTab("ready");
  }

  // The totals, plus anything rejected here that the server hasn't counted yet.
  const cancelledCount =
    (cancelledTotal ?? initialCancelled.length) + cancelled.length - initialCancelled.length;
  const completedCount = completedTotal ?? recent.length;

  const mobileTabs: { id: OrderTab; label: string; count: number }[] = [
    { id: "new", label: "New", count: incoming.length },
    { id: "prep", label: "Prep", count: preparing.length },
    { id: "ready", label: "Ready", count: ready.length },
    ...(live
      ? [
          {
            id: "cancelled" as const,
            label: "Cancelled",
            count: cancelledCount,
          },
          { id: "done" as const, label: "Done", count: completedCount },
        ]
      : []),
  ];

  return (
    <>
      {/* `whenHidden`: a kitchen tablet is usually on another tab or asleep,
          which is precisely when an unnoticed order does the most damage. */}
      {live ? <AutoRefresh interval={8000} whenHidden /> : null}

      <VendorHero
        live={live}
        title="Live orders"
        subtitle={
          restaurantName
            ? `Managing ${restaurantName} — accept, prep, and hand off.`
            : "Your restaurant order board."
        }
      />

      {/* The two kitchen controls: separate cards, grouped close together. */}
      <div className="kitchen-controls">
        {live ? <RingSetup /> : null}
        {live ? (
          <KitchenAlert
            incomingIds={incoming.map((o) => o.id)}
            restaurantName={restaurantName}
            soundPreset={alertSoundPreset}
            soundUrl={alertSoundUrl}
          />
        ) : null}

        {live && pace?.supported && canBusy ? (
          <KitchenBusyControl
            extraMinutes={pace.extraMinutes}
            until={pace.until}
          />
        ) : null}
      </div>

      {actionError ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2.5 text-sm text-red-600"
        >
          <p className="min-w-0">{actionError}</p>
          <button
            type="button"
            className="shrink-0 font-semibold underline"
            onClick={() => setActionError(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Console only. On a phone the segmented tabs directly below carry
          the same four counts, so this was the same numbers twice in a row. */}
      <div className="metric-strip hidden @3xl:grid @3xl:grid-cols-4">
        <VendorMetricCard label="New" value={String(incoming.length)} />
        <VendorMetricCard label="Preparing" value={String(preparing.length)} />
        <VendorMetricCard label="Ready" value={String(ready.length)} />
        <VendorMetricCard label="Cancelled" value={String(cancelledCount)} />
      </div>

      <div className="space-y-4 @3xl:hidden">
        <VendorSegmentedTabs
          tabs={mobileTabs}
          active={mobileTab}
          onChange={setMobileTab}
        />
        {mobileTab === "new" ? (
          <IncomingList orders={incoming} busy={busy} onPatch={patchStatus} acceptWaitSeconds={acceptWaitSeconds} />
        ) : null}
        {mobileTab === "prep" ? (
          <PreparingList orders={preparing} />
        ) : null}
        {mobileTab === "ready" ? (
          <ReadyList
            orders={ready}
            busy={busy}
            onHandover={(o) => void handover(o)}
          />
        ) : null}
        {mobileTab === "cancelled" && live ? (
          <HistoryList
            orders={cancelled}
            empty="Rejected and cancelled orders stay here for your records."
            statusTone="cancelled"
            onViewAll={() => setHistoryDialog("cancelled")}
          />
        ) : null}
        {mobileTab === "done" && live ? (
          <HistoryList
            orders={recent}
            empty="No delivered orders yet."
            statusTone="done"
            onViewAll={() => setHistoryDialog("completed")}
          />
        ) : null}
      </div>

      <div className="hidden gap-4 @3xl:grid @3xl:grid-cols-3">
        <VendorKanbanColumn
          title="New orders"
          count={incoming.length}
          tone="accent"
        >
          <IncomingList orders={incoming} busy={busy} onPatch={patchStatus} acceptWaitSeconds={acceptWaitSeconds} />
        </VendorKanbanColumn>
        <VendorKanbanColumn
          title="Preparing"
          count={preparing.length}
          tone="blue"
        >
          <PreparingList orders={preparing} />
        </VendorKanbanColumn>
        <VendorKanbanColumn title="Ready" count={ready.length} tone="green">
          <ReadyList
            orders={ready}
            busy={busy}
            onHandover={(o) => void handover(o)}
          />
        </VendorKanbanColumn>
      </div>

      {live ? (
        <div className="hidden gap-4 @3xl:grid @3xl:grid-cols-2">
          <VendorPanel
            title="Cancelled"
            accent="red"
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setHistoryDialog("cancelled")}
              >
                View all
              </Button>
            }
          >
            <HistoryList
              orders={cancelled}
              empty="Rejected and cancelled orders stay here for your records."
              statusTone="cancelled"
            />
          </VendorPanel>
          <VendorPanel
            title="Completed"
            accent="green"
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setHistoryDialog("completed")}
              >
                View all
              </Button>
            }
          >
            <HistoryList
              orders={recent}
              empty="No delivered orders yet."
              statusTone="done"
            />
          </VendorPanel>
        </div>
      ) : null}

      {rejecting ? (
        <RejectOrderDialog
          code={rejecting.code}
          busy={busy === rejecting.id}
          onCancel={() => setRejecting(null)}
          onConfirm={async (reason) => {
            const order = rejecting;
            await applyStatus(order, "cancelled", reason);
            setRejecting(null);
          }}
        />
      ) : null}

      {historyDialog ? (
        <VendorOrderHistoryDialog
          open
          kind={historyDialog}
          onClose={() => setHistoryDialog(null)}
        />
      ) : null}
    </>
  );
}
