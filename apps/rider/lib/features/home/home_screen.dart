import 'dart:async';

import 'package:deligro_motion/deligro_motion.dart' show FadeRise, FestivalBanner;
import 'package:deligro_privacy/deligro_privacy.dart' show PermissionCard;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/ist_time.dart';
import '../../core/money.dart' show istDayKey;
import '../../models/dashboard.dart';
import '../../models/rider_me.dart';
import '../../state/availability.dart';
import '../../state/clock.dart';
import '../../state/festival.dart';
import '../../state/insights.dart';
import '../../state/privacy.dart';
import '../../state/providers.dart';
import '../../state/support.dart' show inboxProvider;
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../../state/cash.dart';
import '../cash/cash_strip.dart';
import '../history/history_filters.dart';
import '../history/history_screen.dart' show historyLink;
import '../../widgets/rows.dart' show RowsCard;
import '../notifications/notifications_screen.dart' show NotificationBell;
import '../safety/safety_screen.dart' show SafetyRow;
import '../safety/stale_sos_banner.dart';
import 'availability_card.dart';
import 'current_delivery_card.dart';
import 'dashboard_grid.dart';
import 'weather_notice_card.dart';

/// How often Home asks for its figures again while it is showing.
const dashboardPollEvery = Duration(seconds: 15);

/// The `driver.history` switch in `/api/rider/me`'s `features`.
const _historyFeature = 'driver.history';

/// The rider's home: who they are, with the online switch beside the bell, the
/// delivery in hand, today's counts, the cash to submit, and Safety last. No
/// salary figure shows here (docs/RULE-BOOK.md).
/// Asked again every 15 s while it shows, when
/// the app comes back to the front, and after an availability action.
class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen>
    with WidgetsBindingObserver {
  Timer? _poll;
  bool _tabShowing = true;
  late bool _appInFront;

  /// `/api/rider/me` had answered when the screen last built: the availability
  /// first appearing from it is not an action.
  bool _meReady = false;

  bool get _running => _tabShowing && _appInFront;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final life = WidgetsBinding.instance.lifecycleState;
    _appInFront = life == null || life == AppLifecycleState.resumed;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // An indexed stack keeps every tab alive and turns the tickers of those
    // that are not showing off. That is the signal: no polling out of sight.
    final showing = TickerMode.valuesOf(context).enabled;
    final changed = showing != _tabShowing;
    _tabShowing = showing;
    if (changed && showing) {
      // This can run while the tree is being built (coming back from a page
      // over the tabs), when nothing may be asked again yet.
      WidgetsBinding.instance.addPostFrameCallback((_) => _refresh(cash: true));
    }
    _sync();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final front = state == AppLifecycleState.resumed;
    if (front == _appInFront) return;
    _appInFront = front;
    if (front && _tabShowing) _refresh(cash: true);
    _sync();
  }

  void _sync() {
    if (_running) {
      _poll ??= Timer.periodic(dashboardPollEvery, (_) => _refresh());
    } else {
      _poll?.cancel();
      _poll = null;
    }
  }

  /// The rider id Home last read figures for.
  String? _seenFor;

  AsyncValue<RiderDashboard> _watchDashboard(String id) {
    final provider = dashboardProvider(id);
    if (_seenFor != id) {
      _seenFor = id;
      // A provider left from an earlier visit (a rider who signed out and
      // back in during one app session) still holds that visit's figures:
      // ask again at once rather than wait for the first 15 s tick.
      if (ref.exists(provider)) {
        WidgetsBinding.instance.addPostFrameCallback((_) => _refresh());
      }
    }
    return ref.watch(provider);
  }

  /// The signed-in rider's id once `/api/rider/me` has answered. Every figure
  /// is read for this id and no other.
  String? get _riderId => ref.read(currentMeProvider)?.id;

  /// [cash]: also ask for the cash summary again (the cash panel). Only when Home comes back into view, not on the
  /// 15 s tick, which is the dashboard's alone.
  void _refresh({bool cash = false}) {
    if (!mounted) return;
    if (cash) ref.invalidate(cashSummaryProvider);
    final id = _riderId;
    if (id != null) ref.invalidate(dashboardProvider(id));
  }

  Future<void> _pull() async {
    ref.invalidate(meProvider);
    ref.invalidate(cashSummaryProvider);
    ref.invalidate(inboxProvider);
    final id = _riderId;
    if (id == null) return;
    ref.invalidate(dashboardProvider(id));
    // A failed refresh is the offline banner's business, not an error here.
    await ref
        .read(dashboardProvider(id).future)
        .then<void>((_) {}, onError: (_) {});
  }

  @override
  Widget build(BuildContext context) {
    // After an action: the rider going online, offline or on a break changes
    // the figures at once.
    ref.listen(availabilityProvider, (prev, next) {
      // Not from inside the notification: this can arrive while the
      // provider scheduler is still refreshing (a /me answer on resume), and
      // the dashboard must not be invalidated twice in one pass.
      if (_meReady && prev != null && prev != next) Future.microtask(_refresh);
    });
    // Another rider on this phone: the last one's figures are dropped.
    ref.listen(currentMeProvider.select((m) => m?.id), (prev, next) {
      if (prev != null && prev != next) ref.invalidate(dashboardProvider(prev));
    });
    // Only the signed-in rider's own answer: while another user's loads, or
    // after it failed, nothing of the last rider's shows.
    final me = ref.watch(currentMeProvider);
    _meReady = me != null;
    final dash = me == null
        ? const AsyncValue<RiderDashboard>.loading()
        : _watchDashboard(me.id);
    // A greeting only while the rider has nothing to carry, and only once that
    // is known: this is a work screen.
    final festival = ref.watch(festivalProvider);
    final free = dash.value != null && dash.value!.current == null && me?.activeDeliveryId == null;
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          onRefresh: _pull,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
            children: [
              // Also before the rider's details arrive: it holds the switch.
              _RiderHeader(me: me),
              if (festival != null && festival.title.isNotEmpty && free)
                Padding(
                  key: const Key('festival-greeting'),
                  padding: const EdgeInsets.only(top: 16),
                  child: FestivalBanner(festival, compact: true, radius: radiusBlock),
                ),
              const AvailabilityCard(),
              // The app puts riders online by itself, where nothing may be asked.
              PermissionCard(
                gate: ref.watch(permissionGateProvider),
                id: 'rider_notifications',
                margin: const EdgeInsets.only(top: 12),
              ),
              const StaleSosBanner(),
              for (final w in dash.value?.weather ?? const <WeatherNotice>[]) WeatherNoticeCard(notice: w),
              const SizedBox(height: 16),
              ..._figures(context, me, dash),
              const SizedBox(height: 16),
              const RowsCard(children: [SafetyRow()]),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _figures(
    BuildContext context,
    RiderMe? me,
    AsyncValue<RiderDashboard> dash,
  ) {
    final c = context.colors;
    final d = dash.value;
    if (d == null) {
      if (dash.hasError) {
        return [
          Panel(
            child: Column(
              children: [
                Text(
                  "Couldn't load today's figures",
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const SizedBox(height: 4),
                Text(
                  'Check your connection and try again.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: c.muted),
                ),
                const SizedBox(height: 12),
                OutlinedButton(
                  key: const Key('dashboard-retry'),
                  onPressed: _refresh,
                  child: const Text('Try again'),
                ),
              ],
            ),
          ),
          const CashPanel(),
        ];
      }
      return const [_FiguresSkeleton(), CashPanel()];
    }
    final historyOn = me?.feature(_historyFeature) ?? true;
    return [
      FadeRise(
        key: const ValueKey('figures-delivery'),
        child: CurrentDeliveryCard(current: d.current, onTap: () => context.go('/jobs')),
      ),
      const SizedBox(height: 16),
      FadeRise(
        key: const ValueKey('figures-counts'),
        index: 1,
        child: CountGrid(
          today: d.today,
          toJobs: () => context.go('/jobs'),
          toHistory: historyOn
              ? (outcome) => context.go(
                  historyLink(range: HistoryRange.today, outcome: outcome),
                )
              : null,
        ),
      ),
      const CashPanel(),
      const SizedBox(height: 14),
      _UpdatedLine(
        at: d.updatedAt,
        now: ref.read(clockProvider)(),
        stale: dash.hasError,
      ),
    ];
  }
}

/// Today's figures while they load: the shape of what is coming, so nothing
/// jumps when it arrives.
class _FiguresSkeleton extends StatelessWidget {
  const _FiguresSkeleton();

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    Widget box(double height, List<Widget> lines) => Container(
      constraints: BoxConstraints(minHeight: height),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: BorderRadius.circular(radiusBlock),
        border: Border.all(color: c.line),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: lines),
    );
    final tile = box(96, const [
      SkeletonBlock(width: 96),
      SizedBox(height: 14),
      SkeletonBlock(width: 36, height: 24),
    ]);
    return Semantics(
      key: const Key('figures-loading'),
      label: "Loading today's figures",
      liveRegion: true,
      excludeSemantics: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          box(58, const [SkeletonBlock(width: 170, height: 22)]),
          const SizedBox(height: 16),
          for (var row = 0; row < 3; row++) ...[
            if (row > 0) const SizedBox(height: 10),
            Row(children: [Expanded(child: tile), const SizedBox(width: 10), Expanded(child: tile)]),
          ],
        ],
      ),
    );
  }
}

class _UpdatedLine extends StatelessWidget {
  const _UpdatedLine({
    required this.at,
    required this.now,
    required this.stale,
  });

  final DateTime? at;

  /// The phone's clock, to tell figures from another day.
  final DateTime now;
  final bool stale;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final style = TextStyle(
      color: c.muted,
      fontSize: 12.5,
      fontWeight: FontWeight.w600,
    );
    return Column(
      children: [
        if (at != null)
          Text(
            // Figures from an earlier day say which day.
            'Updated ${istDayKey(at!) == istDayKey(now) ? istClock(at!) : istDayTime(at!)}',
            textAlign: TextAlign.center,
            style: style,
          ),
        if (stale)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(
              "Couldn't refresh just now. Showing the last figures.",
              key: const Key('dashboard-stale'),
              textAlign: TextAlign.center,
              style: style.copyWith(color: c.deal),
            ),
          ),
      ],
    );
  }
}

class _RiderHeader extends StatelessWidget {
  const _RiderHeader({required this.me});

  /// Null until `/api/rider/me` has answered.
  final RiderMe? me;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final me = this.me;
    final name = (me?.name ?? '').trim();
    final initial = name.isEmpty ? '' : name.characters.first.toUpperCase();
    return Row(
      children: [
        SizedBox(
          width: 52,
          height: 52,
          child: NetImage(
            url: me?.avatarUrl,
            radius: 26,
            fallback: Text(
              initial,
              style: TextStyle(
                color: c.onAccent,
                fontSize: 22,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (name.isNotEmpty)
                Text(
                  name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              if (me?.riderCode != null) ...[
                const SizedBox(height: 4),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: c.surface2,
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    me!.riderCode!,
                    style: dataStyle(context, size: 13),
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(width: 8),
        const AvailabilityToggle(),
        const NotificationBell(),
      ],
    );
  }
}
