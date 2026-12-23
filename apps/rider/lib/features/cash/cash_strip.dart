import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/feature_routes.dart' show cashFeature;
import '../../core/money.dart';
import '../../state/cash.dart';
import '../../state/providers.dart' show currentMeProvider, riderKeyProvider;
import '../../theme/app_theme.dart';
import 'cash_screen.dart' show cashPath;

/// The cash the rider holds, or null while unknown, on error, or when none.
/// The More badge. Null, and not asked for, while the rider's `driver.cash`
/// switch is off.
int? pendingCash(WidgetRef ref) {
  if (!cashOn(ref)) return null;
  final s = ref.watch(cashSummaryProvider(ref.watch(riderKeyProvider))).value;
  if (s == null || s.pending <= 0) return null;
  return s.pending;
}

/// Whether the Cash section is switched on for this rider (Admin → Feature
/// access). Not until `/api/rider/me` has answered, so a rider whose switch is
/// off never sends a cash request the server would refuse.
bool cashOn(WidgetRef ref) => ref.watch(currentMeProvider)?.feature(cashFeature) ?? false;

/// Home: the cash the rider still has to hand in, what they collected today and
/// from how many orders, and what is left to collect on the orders they carry.
/// Always there while `driver.cash` is on; opens the Cash screen.
class CashPanel extends ConsumerWidget {
  const CashPanel({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!cashOn(ref)) return const SizedBox.shrink();
    final s = ref.watch(cashSummaryProvider(ref.watch(riderKeyProvider))).value;
    if (s == null) return const SizedBox.shrink();
    final c = context.colors;
    final tone = s.over ? c.deal : c.ink;
    final muted = TextStyle(color: c.muted, fontSize: 13, height: 1.3);
    final orders = s.cashOrdersToday;
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(radiusBlock),
      side: BorderSide(color: s.over ? c.deal : c.line),
    );
    Widget figure(Key key, String label, int amount, String caption) => Expanded(
      child: Column(
        key: key,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: muted.copyWith(fontWeight: FontWeight.w700)),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(money(amount), style: dataStyle(context, size: 18, weight: FontWeight.w800)),
          ),
          Text(caption, style: muted),
        ],
      ),
    );
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Material(
        color: s.over ? c.dealSoft : c.surface,
        shape: shape,
        child: InkWell(
          key: const Key('home-cash'),
          customBorder: shape,
          onTap: () => context.push(cashPath),
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Cash to submit', style: muted.copyWith(fontWeight: FontWeight.w700)),
                          FittedBox(
                            fit: BoxFit.scaleDown,
                            alignment: Alignment.centerLeft,
                            child: Text(
                              money(s.available),
                              key: const Key('home-cash-amount'),
                              style: dataStyle(context, size: 28, weight: FontWeight.w800).copyWith(color: tone),
                            ),
                          ),
                          Text(
                            s.submittedAwaiting > 0
                                ? '${money(s.submittedAwaiting)} sent, waiting to be confirmed'
                                : s.available > 0
                                ? 'Give it to your manager or the owner'
                                : 'Nothing to hand in',
                            style: muted,
                          ),
                        ],
                      ),
                    ),
                    Icon(Icons.chevron_right_rounded, color: c.muted),
                  ],
                ),
                Divider(height: 24, color: c.line),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    figure(
                      const Key('home-cash-today'),
                      'Collected today',
                      s.collectedToday,
                      orders == null
                          ? 'From cash orders'
                          : orders == 1
                          ? '1 cash order'
                          : '$orders cash orders',
                    ),
                    const SizedBox(width: 12),
                    figure(const Key('home-cash-to-collect'), 'To collect now', s.toCollect, 'On your current orders'),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
