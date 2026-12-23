import 'package:deligro_motion/deligro_motion.dart' show PressScale, SwapFade;
import 'package:flutter/material.dart';

import '../../models/dashboard.dart';
import '../../theme/app_theme.dart';
import '../history/history_screen.dart' show notDeliveredWire;

/// One count on Home (figures 1-6): a tinted tile that taps through.
class CountTile extends StatelessWidget {
  const CountTile({
    super.key,
    required this.label,
    required this.value,
    required this.icon,
    required this.tint,
    required this.iconColor,
    this.subtitle,
    this.onTap,
  });

  final String label;
  final int value;
  final IconData icon;

  /// The tile's wash (a token at low strength), and the icon's colour.
  final Color tint;
  final Color iconColor;
  final String? subtitle;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Semantics(
      button: onTap != null,
      label: '$label, $value${subtitle == null ? '' : ', $subtitle'}',
      excludeSemantics: true,
      child: PressScale(
        enabled: onTap != null,
        child: Material(
        color: Color.alphaBlend(tint, c.surface),
        borderRadius: BorderRadius.circular(radiusBlock),
        child: InkWell(
          borderRadius: BorderRadius.circular(radiusBlock),
          onTap: onTap,
          child: Container(
            constraints: const BoxConstraints(minHeight: 96),
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(radiusBlock),
              border: Border.all(color: c.line),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(top: 1),
                      child: Icon(icon, size: 18, color: iconColor),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        label,
                        style: TextStyle(
                          color: c.muted,
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          height: 1.2,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                // A count, never money: the old and new figure overlap for a
                // moment while one gives way to the other.
                SwapFade(
                  value: value,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    '$value',
                    style: dataStyle(context, size: 28, weight: FontWeight.w800),
                  ),
                ),
                if (subtitle != null)
                  Text(
                    subtitle!,
                    style: TextStyle(
                      color: c.muted,
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
              ],
            ),
          ),
        ),
        ),
      ),
    );
  }
}

/// Figures 1-6 in two columns. [toJobs] and [toHistory] are the taps; a null
/// [toHistory] (History switched off) leaves the three History tiles plain.
class CountGrid extends StatelessWidget {
  const CountGrid({
    super.key,
    required this.today,
    required this.toJobs,
    required this.toHistory,
  });

  final DashToday today;
  final VoidCallback toJobs;
  final void Function(String? outcome)? toHistory;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final history = toHistory;
    Widget pair(Widget a, Widget b) => IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(child: a),
          const SizedBox(width: 10),
          Expanded(child: b),
        ],
      ),
    );
    return Column(
      children: [
        pair(
          CountTile(
            key: const Key('tile-completed'),
            label: 'Delivered today',
            value: today.completed,
            icon: Icons.check_circle_outline_rounded,
            tint: c.green.withValues(alpha: 0.14),
            iconColor: c.green,
            onTap: history == null ? null : () => history('delivered'),
          ),
          CountTile(
            key: const Key('tile-deliveries'),
            label: 'Accepted today',
            value: today.deliveries,
            icon: Icons.local_shipping_outlined,
            tint: c.surface2.withValues(alpha: 0.6),
            iconColor: c.ink,
            // Not a way into History (ruling P4-R-APP1, Home and History never
            // disagree): this counts jobs accepted today, still running ones
            // too, while History lists finished jobs by the day they ended,
            // and its filter cannot say "accepted today".
            onTap: null,
          ),
        ),
        const SizedBox(height: 10),
        pair(
          CountTile(
            key: const Key('tile-pending'),
            label: 'Pending',
            value: today.pending,
            icon: Icons.notifications_active_outlined,
            tint: c.accent.withValues(alpha: 0.14),
            iconColor: c.accentInk,
            onTap: toJobs,
          ),
          CountTile(
            key: const Key('tile-accepted'),
            label: 'To pick up',
            value: today.accepted,
            icon: Icons.assignment_turned_in_outlined,
            tint: c.blue.withValues(alpha: 0.14),
            iconColor: c.blue,
            onTap: toJobs,
          ),
        ),
        const SizedBox(height: 10),
        pair(
          CountTile(
            key: const Key('tile-picked-up'),
            label: 'Picked up',
            value: today.pickedUp,
            icon: Icons.shopping_bag_outlined,
            tint: c.pop.withValues(alpha: 0.22),
            iconColor: dark ? c.pop : c.popInk,
            onTap: toJobs,
          ),
          CountTile(
            key: const Key('tile-cancelled'),
            label: 'Cancelled',
            value: today.cancelled,
            icon: Icons.cancel_outlined,
            tint: c.deal.withValues(alpha: 0.12),
            iconColor: c.deal,
            subtitle: today.failed > 0 ? '${today.failed} failed' : null,
            onTap: history == null ? null : () => history(notDeliveredWire),
          ),
        ),
      ],
    );
  }
}
