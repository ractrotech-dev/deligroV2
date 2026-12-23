import 'package:deligro_motion/deligro_motion.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api.dart';
import '../../core/feature_gates.dart';
import '../../core/format.dart';
import '../../models/dashboard.dart';
import '../../state/dashboard.dart';
import '../../state/festival.dart';
import '../../state/growth.dart';
import '../../state/session.dart';
import '../../state/store.dart';
import '../../theme/app_theme.dart';
import '../../widgets/fit.dart';
import '../../widgets/form_bits.dart';
import '../../widgets/stage.dart';
import '../../widgets/states.dart';
import '../shell/shop_switcher.dart';
import '../store/open_close.dart';

/// The dashboard (requirements §1), laid out as the client's mockup: the shop,
/// then every figure in a two-column grid, then marketing requests.
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final dash = ref.watch(dashboardProvider);
    return Scaffold(
      appBar: AppBar(
        title: const ShopSwitcher(),
        centerTitle: false,
        actions: [
          const ShopOpenSwitch(),
          IconButton(
            tooltip: 'Notifications',
            onPressed: () => context.push('/more/notifications'),
            icon: Badge(
              isLabelVisible: ref.watch(unreadCountProvider) > 0,
              label: Text(ref.watch(unreadCountProvider) > 99 ? '99+' : '${ref.watch(unreadCountProvider)}'),
              child: const Icon(Icons.notifications_none_rounded),
            ),
          ),
          // Room for a "99+" on the bell.
          const SizedBox(width: 16),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () =>
            Future.wait([ref.read(dashboardProvider.notifier).refresh(), ref.read(storeProvider.notifier).refresh()]),
        child: dash.when(
          // The shop card and the figure grid, in the shape they load into.
          loading: () => Semantics(
            label: 'Loading the dashboard',
            child: ExcludeSemantics(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                children: [
                  const SkeletonBlock(height: 68, radius: radiusBlock),
                  const SizedBox(height: 12),
                  TwoUp(children: [for (var i = 0; i < 8; i++) const SkeletonBlock(height: 108, radius: radiusBlock)]),
                ],
              ),
            ),
          ),
          error: (e, _) => ListView(
            children: [
              const SizedBox(height: 48),
              StateMessage(
                icon: Icons.cloud_off_rounded,
                title: 'The dashboard couldn\'t load',
                body: e is ApiException ? e.friendly() : 'Check your internet.',
                action: 'Retry',
                onAction: () => ref.invalidate(dashboardProvider),
              ),
            ],
          ),
          data: (d) => FadeRise(child: _Body(d: d)),
        ),
      ),
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body({required this.d});
  final Dashboard d;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(vendorMeProvider).value;
    final festival = ref.watch(festivalProvider);
    final money = d.money;
    final c = context.colors;
    // Sections the shop's switches turn off: the tiles stay, the way in goes.
    final reportsOn = me?.can(reportsFeature) ?? true;
    final marketingOn = me?.can(marketingFeature) ?? true;
    final earningsOn = me?.can(earningsFeature) ?? true;
    void toReports() => context.go('/reports');

    final tiles = <Widget>[
      if (earningsOn)
        _Tile(
          icon: Icons.today_rounded,
          tint: c.muted,
          label: 'Today\'s sale',
          value: rupees(d.todaySale),
          change: d.todayChange,
          changeNote: 'vs yesterday',
          onTap: reportsOn ? toReports : null,
        ),
      if (earningsOn)
        _Tile(
          icon: Icons.storefront_rounded,
          tint: c.muted,
          label: 'Total sale',
          value: rupees(d.totalSale),
          change: d.monthChange,
          changeNote: 'this month vs last',
          onTap: reportsOn ? toReports : null,
        ),
      _Tile(
        icon: Icons.notifications_active_rounded,
        tint: c.accentInk,
        label: 'New orders',
        value: '${d.liveNew}',
        highlight: d.liveNew > 0,
        onTap: () => context.go('/orders?filter=new'),
      ),
      if (d.liveInKitchen > 0)
        _Tile(
          icon: Icons.soup_kitchen_rounded,
          tint: popText(context),
          label: 'In the kitchen',
          value: '${d.liveInKitchen}',
          onTap: () => context.go('/orders?filter=${d.livePreparing > 0 ? 'preparing' : 'accepted'}'),
        ),
      _Tile(
        icon: Icons.shopping_bag_rounded,
        tint: c.green,
        label: 'Ready for pickup',
        value: '${d.liveReady}',
        onTap: () => context.go('/orders?filter=ready'),
      ),
      _Tile(
        icon: Icons.delivery_dining_rounded,
        tint: c.blue,
        label: 'Out for delivery',
        value: '${d.liveOutForDelivery}',
        onTap: () => context.go('/orders?filter=out'),
      ),
      _Tile(
        icon: Icons.check_circle_rounded,
        tint: c.green,
        label: 'Completed today',
        value: '${d.todayCompleted}',
        onTap: () => context.go('/orders?tab=past'),
      ),
      _Tile(
        icon: Icons.cancel_rounded,
        tint: c.deal,
        label: 'Cancelled today',
        value: '${d.todayCancelled}',
        onTap: () => context.go('/orders?tab=past&kind=cancelled'),
      ),
      if (money != null) ...[
        _Tile(
          icon: Icons.verified_rounded,
          tint: c.green,
          label: 'Paid orders',
          value: '${money.paidOrders}',
          note: money.partlyPaidOrders > 0 ? '${money.partlyPaidOrders} partly paid' : null,
          onTap: () => context.go('/payments'),
        ),
        _Tile(
          icon: Icons.schedule_rounded,
          tint: popText(context),
          label: 'Unpaid orders',
          value: '${money.unpaidOrders}',
          onTap: () => context.go('/payments'),
        ),
      ],
    ];

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
      children: [
        SoftReveal(
          child: festival == null || festival.title.isEmpty
              ? const SizedBox(width: double.infinity)
              : Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: FestivalBanner(festival, compact: true, radius: radiusBlock),
                ),
        ),
        if (me != null) _ShopCard(name: me.activeShop.name, ordersToday: d.todayOrders),
        const SizedBox(height: 12),
        TwoUp(children: tiles),
        if (money != null) ...[
          const SizedBox(height: 10),
          _WideTile(
            icon: Icons.account_balance_wallet_rounded,
            tint: money.paymentDue < 0 ? c.deal : c.green,
            label: money.paymentDue < 0 ? 'You owe Deligro' : 'Payment due to you',
            value: rupees(money.paymentDue.abs()),
            note: money.paymentDue < 0
                ? 'Earlier adjustments came to more than your unpaid orders'
                : 'Earnings on delivered orders not yet paid to you',
            onTap: () => context.go('/payments'),
          ),
          const SizedBox(height: 10),
          _WideTile(
            icon: Icons.savings_rounded,
            tint: c.green,
            label: 'Total vendor earnings',
            value: rupees(money.totalEarnings),
            note: 'After Deligro commission and adjustments, all delivered orders',
            onTap: () => context.go('/payments'),
          ),
        ] else ...[
          const SizedBox(height: 10),
          Text(
            'Earnings and payments are switched off for your shop by Deligro.',
            style: TextStyle(color: c.muted, fontSize: 13),
          ),
        ],
        if (marketingOn) ...[const SizedBox(height: 10), _MarketingRow(m: d.marketing)],
      ],
    );
  }
}

class _ShopCard extends ConsumerWidget {
  const _ShopCard({required this.name, required this.ordersToday});
  final String name;
  final int ordersToday;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final store = ref.watch(storeProvider).value?.store;
    final closed = store == null || store.takingOrders ? null : statusWords(store);
    return Material(
      color: c.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(radiusBlock),
        side: BorderSide(color: c.line),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(radiusBlock),
        onTap: () => context.push('/more/store'),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: Image.asset('assets/brand/mark.png', width: 46, height: 46),
              ),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 2),
                    Text('$ordersToday orders today', style: TextStyle(color: c.muted, fontSize: 13)),
                    // Why, and until when: the switch above only says off.
                    SoftReveal(
                      alignment: Alignment.topLeft,
                      child: SwapFade(
                        value: closed,
                        alignment: Alignment.topLeft,
                        child: closed == null
                            ? const SizedBox.shrink()
                            : Padding(
                                padding: const EdgeInsets.only(top: 2),
                                child: Text(closed, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                              ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({
    required this.icon,
    required this.tint,
    required this.label,
    required this.value,
    this.onTap,
    this.change,
    this.changeNote,
    this.note,
    this.highlight = false,
  });

  final IconData icon;
  final Color tint;
  final String label;
  final String value;

  /// Null: the tile is a figure only (its section is switched off).
  final VoidCallback? onTap;
  final double? change;
  final String? changeNote;
  final String? note;
  final bool highlight;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final up = (change ?? 0) >= 0;
    // On a narrow tile "Completed" needs every point it can get.
    final tight = tightWidth(context);
    // Two lines of label on every tile, so the figures of a row line up.
    final labelHeight = MediaQuery.textScalerOf(context).scale(12.5) * 1.2 * 2;
    final tile = Material(
      color: highlight ? c.accentSoft : c.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(radiusBlock),
        side: BorderSide(color: highlight ? c.accent.withValues(alpha: .5) : c.line),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(radiusBlock),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: tight ? 24 : 28,
                    height: tight ? 24 : 28,
                    decoration: BoxDecoration(
                      color: tint.withValues(alpha: .13),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Icon(icon, size: tight ? 15 : 17, color: tint),
                  ),
                  SizedBox(width: tight ? 5 : 8),
                  Expanded(
                    child: ConstrainedBox(
                      constraints: BoxConstraints(minHeight: labelHeight),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          label,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(color: c.muted, fontSize: 12.5, fontWeight: FontWeight.w600, height: 1.2),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                // The old figure fades out for the new one; it never counts through others.
                child: SwapFade(
                  value: value,
                  alignment: Alignment.centerLeft,
                  child: Text(value, softWrap: false, style: dataStyle(context, size: 21, weight: FontWeight.w800)),
                ),
              ),
              if (change != null)
                Text(
                  '${up ? '↑' : '↓'} ${change!.abs().toStringAsFixed(change!.abs() < 10 ? 1 : 0)}% ${changeNote ?? ''}',
                  maxLines: 2,
                  style: TextStyle(
                    color: up ? c.green : c.deal,
                    fontSize: 11.5,
                    height: 1.2,
                    fontWeight: FontWeight.w700,
                  ),
                )
              else if (note != null)
                OneLine(note!, style: TextStyle(color: c.muted, fontSize: 11.5)),
            ],
          ),
        ),
      ),
    );
    return PressScale(enabled: onTap != null, child: tile);
  }
}

class _WideTile extends StatelessWidget {
  const _WideTile({
    required this.icon,
    required this.tint,
    required this.label,
    required this.value,
    required this.note,
    required this.onTap,
  });
  final IconData icon;
  final Color tint;
  final String label;
  final String value;
  final String note;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Material(
      color: c.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(radiusBlock),
        side: BorderSide(color: c.line),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(radiusBlock),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(color: tint.withValues(alpha: .14), borderRadius: BorderRadius.circular(12)),
                child: Icon(icon, color: tint),
              ),
              const SizedBox(width: 16),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      style: TextStyle(color: c.muted, fontSize: 12.5, fontWeight: FontWeight.w600),
                    ),
                    SwapFade(
                      value: value,
                      alignment: Alignment.centerLeft,
                      child: OneLine(value, style: dataStyle(context, size: 22, weight: FontWeight.w800)),
                    ),
                    Text(note, style: TextStyle(color: c.muted, fontSize: 11.5)),
                  ],
                ),
              ),
              Icon(Icons.chevron_right_rounded, color: c.muted),
            ],
          ),
        ),
      ),
    );
  }
}

class _MarketingRow extends ConsumerWidget {
  const _MarketingRow({required this.m});
  final MarketingCounts m;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final parts = <String>[
      if (m.pending > 0) '${m.pending} pending',
      if (m.approved > 0) '${m.approved} approved',
      if (m.inProgress > 0) '${m.inProgress} running',
      if (m.completed > 0) '${m.completed} completed',
      if (m.rejected > 0) '${m.rejected} rejected',
    ];
    final summary = parts.isEmpty ? 'Ask Deligro to feature your shop or run a campaign' : parts.join(' · ');
    return Material(
      color: c.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(radiusBlock),
        side: BorderSide(color: c.line),
      ),
      child: ListTile(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusBlock)),
        // The same insets as the wide tiles above it.
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
        horizontalTitleGap: 12,
        leading: Container(
          width: 40,
          height: 40,
          decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(12)),
          child: Icon(Icons.campaign_rounded, color: c.muted),
        ),
        title: Text('Marketing requests', style: const TextStyle(fontWeight: FontWeight.w700)),
        subtitle: Text(summary, style: TextStyle(color: c.muted, fontSize: 13)),
        trailing: Icon(Icons.chevron_right_rounded, color: c.muted),
        onTap: () => context.push('/more/marketing'),
      ),
    );
  }
}
