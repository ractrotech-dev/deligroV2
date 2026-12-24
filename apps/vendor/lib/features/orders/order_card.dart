import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../models/order.dart';
import '../../theme/app_theme.dart';
import '../../widgets/fit.dart';
import '../../widgets/stage.dart';

/// One order in a list: ID, time, items and destination on the left; status,
/// payment and amount on the right. Tap for the full order.
class OrderCard extends ConsumerWidget {
  const OrderCard({super.key, required this.order});
  final VendorOrder order;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final o = order;
    final col = stageColors(context, o.stage);
    final items = '${o.itemCount} ${o.itemCount == 1 ? 'item' : 'items'}';
    final meta = TextStyle(color: c.muted, fontSize: 12.5);
    Widget pair(Widget left, Widget right) => Row(
      children: [
        Expanded(child: left),
        const SizedBox(width: 8),
        right,
      ],
    );

    return PressScale(
      child: Card(
        margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 5),
        elevation: 0,
        color: c.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(radiusBlock),
          side: BorderSide(color: o.stage == OrderStage.newOrder ? c.accent.withValues(alpha: .55) : c.line),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => context.push('/orders/${o.id}'),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(color: col.bg, borderRadius: BorderRadius.circular(12)),
                  child: Icon(stageIcon(o.stage), color: col.fg, size: 21),
                ),
                const SizedBox(width: 12),
                // Line by line, not two columns: a wide amount or status then takes
                // width from its own line only, never from the customer's name.
                Expanded(
                  child: Column(
                    children: [
                      Row(
                        children: [
                          Text(o.code, style: dataStyle(context, size: 15, weight: FontWeight.w800)),
                          const SizedBox(width: 8),
                          // Short of room, the status gets smaller; the code never does.
                          Expanded(
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              alignment: Alignment.centerRight,
                              child: StagePill(o.stage, outForDelivery: o.status == 'on_the_way'),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 5),
                      pair(
                        Text(placedAt(o.createdAt), style: meta),
                        Text(rupees(o.shopAmount), style: dataStyle(context, size: 15, weight: FontWeight.w800)),
                      ),
                      const SizedBox(height: 4),
                      pair(
                        Text(
                          '$items · ${o.customerName}',
                          maxLines: tightWidth(context) ? 3 : 2,
                          overflow: TextOverflow.ellipsis,
                          style: meta,
                        ),
                        PaymentChip(method: o.paymentMethod, status: o.paymentStatus),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
