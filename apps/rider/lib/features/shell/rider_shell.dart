import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/ring.dart';
import '../../core/api.dart';
import '../../core/update_check.dart' show updateProvider;
import '../../models/rider_me.dart';
import '../../state/cash.dart' show cashSummaryProvider;
import '../../state/clock.dart' show clockProvider;
import '../../state/providers.dart';
import '../../state/prefs.dart' show prefsProvider;
import '../../state/safety.dart' show cacheOfflineEssentials, safetyRepoProvider, sosQueueProvider;
import '../../state/support.dart' show inboxProvider, savedSupportContact, supportRepoProvider;
import '../../state/user_data.dart' show userDataGuardProvider;
import '../../theme/app_theme.dart';
import '../earnings/earnings_screen.dart';
import '../earnings/earnings_widgets.dart' show earningsFeature;
import '../history/history_screen.dart';
import '../home/availability_actions.dart';
import '../home/home_screen.dart';
import '../jobs/jobs_screen.dart';
import '../more/more_screen.dart';

/// One tab of the bottom bar and the routes behind it.
class RiderTab {
  const RiderTab({
    required this.id,
    required this.label,
    required this.icon,
    required this.selectedIcon,
    required this.route,
    this.feature,
  });

  /// One of [riderTabOrder].
  final String id;
  final String label;
  final IconData icon;
  final IconData selectedIcon;

  /// The tab's root route (`/home`) with its sub-routes under it.
  final GoRoute route;

  /// The `/api/rider/me` feature switch that shows this tab; null = always.
  /// A tab whose switch is off is left out of the bar (its branch stays
  /// registered so the others keep their places, and the router sends a deep
  /// link to it Home).
  final String? feature;

  bool shownFor(RiderMe? me) => feature == null || me == null || me.feature(feature!);
}

/// The bar's order, whichever tabs a phase has registered.
const riderTabOrder = ['home', 'jobs', 'earnings', 'history', 'more'];

final _home = RiderTab(
  id: 'home',
  label: 'Home',
  icon: Icons.home_outlined,
  selectedIcon: Icons.home_rounded,
  route: GoRoute(path: '/home', builder: (_, _) => const HomeScreen()),
);

final _jobs = RiderTab(
  id: 'jobs',
  label: 'Jobs',
  icon: Icons.two_wheeler_outlined,
  selectedIcon: Icons.two_wheeler_rounded,
  route: jobsRoute,
);

final _earnings = RiderTab(
  id: 'earnings',
  label: 'Salary',
  icon: Icons.account_balance_wallet_outlined,
  selectedIcon: Icons.account_balance_wallet_rounded,
  route: earningsRoute,
  feature: earningsFeature,
);

final _history = RiderTab(
  id: 'history',
  label: 'History',
  icon: Icons.history_rounded,
  selectedIcon: Icons.history_rounded,
  route: historyRoute,
  feature: historyFeature,
);

final _more = RiderTab(
  id: 'more',
  label: 'More',
  icon: Icons.more_horiz_rounded,
  selectedIcon: Icons.more_horiz_rounded,
  route: moreRoute,
);

/// The tabs in the bar. Phase 1 registers Home and More, Phase 2 Jobs and
/// Phase 3 Earnings and Phase 4 History (the order is fixed by
/// [riderTabOrder], not by where they are added).
final List<RiderTab> riderTabs =
    ([_home, _jobs, _earnings, _history, _more]..sort(
          (a, b) => riderTabOrder
              .indexOf(a.id)
              .compareTo(riderTabOrder.indexOf(b.id)),
        ))
        .toList(growable: false);

/// How often, at most, coming back to the front asks for a forced update.
const updateRecheckEvery = Duration(minutes: 15);

/// How often, at most, the offline SOS essentials are fetched again.
const essentialsEvery = Duration(minutes: 30);

/// The frame around the tabs: the offline banner, the page, the bottom bar.
class RiderShell extends ConsumerStatefulWidget {
  const RiderShell({super.key, required this.shell});

  final StatefulNavigationShell shell;

  @override
  ConsumerState<RiderShell> createState() => _RiderShellState();
}

class _RiderShellState extends ConsumerState<RiderShell>
    with WidgetsBindingObserver, AvailabilityActions<RiderShell> {
  /// When the update check last ran: the app asks at launch, then again on
  /// coming back to the front at most every [updateRecheckEvery].
  DateTime? _updateCheckedAt;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _updateCheckedAt = _now();
    ref.read(boardRingerProvider.notifier).opened();
    _resumeAlerts();
    // Riders are active unless they switch off: each answer from the website
    // that says so puts them online, whatever tab is showing.
    ref.listenManual(currentMeProvider, (_, me) {
      if (me == null || !me.startOnline || me.availability.isOnline) return;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(startOnline());
      });
    }, fireImmediately: true);
  }

  DateTime _now() {
    try {
      return ref.read(clockProvider)();
    } catch (_) {
      return DateTime.now();
    }
  }

  /// A forced update published mid-shift must reach a rider who keeps the app
  /// open for hours: asked again on resume, at most every 15 minutes. A forced
  /// answer takes the app to the update screen (router.dart).
  void _recheckUpdate() {
    final now = _now();
    final last = _updateCheckedAt;
    if (last != null && now.difference(last) < updateRecheckEvery) return;
    _updateCheckedAt = now;
    ref.invalidate(updateProvider);
  }

  /// Delivery steps saved with no signal go now, when the shell starts and
  /// each time the app comes back, whatever tab is showing (single-flight:
  /// the queue shares a flush already on its way).
  void _sendSavedSteps() {
    try {
      final queue = ref.read(actionQueueProvider);
      if (queue.current.isNotEmpty) unawaited(queue.flush());
    } catch (_) {}
  }

  /// An "Alert Deligro" that was not confirmed before the app closed is tried
  /// again now (and every 15 s after, by the queue itself).
  void _resumeAlerts() {
    _sendSavedSteps();
    try {
      ref.read(userDataGuardProvider);
      unawaited(ref.read(sosQueueProvider).flush());
    } catch (_) {}
    _cacheEssentials();
  }

  /// When the offline essentials were last fetched.
  DateTime? _essentialsAt;

  /// What a first SOS made with no signal needs, fetched while there is
  /// signal: Deligro's support number and the emergency contact. Silent. At
  /// most every [essentialsEvery] (resume is frequent; these rarely change),
  /// unless the support number is not on the phone yet.
  void _cacheEssentials() {
    final now = _now();
    final last = _essentialsAt;
    bool missing() {
      try {
        final kept = savedSupportContact(ref.read(prefsProvider));
        return !kept.hasPhone && !kept.hasWhatsapp;
      } catch (_) {
        return true;
      }
    }

    if (last != null && now.difference(last) < essentialsEvery && !missing()) return;
    _essentialsAt = now;
    try {
      unawaited(
        cacheOfflineEssentials(
          support: ref.read(supportRepoProvider),
          safety: ref.read(safetyRepoProvider),
          prefs: ref.read(prefsProvider),
          uid: ref.read(userIdProvider),
          currentUid: () => ref.read(userIdProvider),
        ),
      );
    } catch (_) {}
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  /// `/api/rider/me` is read again each time the app comes back to the front,
  /// so the rider never acts on a status that is hours old.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      // Opening the app silences the siren; the offers waiting now are seen.
      ref.read(boardRingerProvider.notifier).opened();
      ref.invalidate(meProvider);
      // Cash may have been collected or confirmed while the app was away.
      ref.invalidate(cashSummaryProvider);
      // The bell's count may have grown while the app was away.
      ref.invalidate(inboxProvider);
      _recheckUpdate();
      _resumeAlerts();
    }
  }

  @override
  Widget build(BuildContext context) {
    // The saved delivery steps stay in hand while the app runs, so a change of
    // user reaches the queue (only the signed-in rider's steps are sent).
    ref.listen(actionQueueProvider, (_, _) {}, onError: (_, _) {});
    final shell = widget.shell;
    final meAsync = ref.watch(meProvider);
    final banner = showsOfflineBanner(meAsync);
    // The bar shows only the tabs whose switch is on; branch indexes stay put.
    final me = ref.watch(currentMeProvider);
    final shown = [
      for (var i = 0; i < riderTabs.length; i++)
        if (riderTabs[i].shownFor(me)) i,
    ];
    final selected = shown.indexOf(shell.currentIndex);
    return Scaffold(
      // Not for Jobs (see its screen).
      resizeToAvoidBottomInset: riderTabs[shell.currentIndex].id != 'jobs',
      body: Column(
        children: [
          const OfflineBanner(),
          // The banner already stands clear of the status bar, and the tab bar
          // below of the phone's bottom edge.
          Expanded(
            child: MediaQuery.removePadding(
              context: context,
              removeTop: banner,
              removeBottom: true,
              child: shell,
            ),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: selected < 0 ? 0 : selected,
        onDestinationSelected: (i) => shell.goBranch(
          shown[i],
          initialLocation: shown[i] == shell.currentIndex,
        ),
        destinations: [
          for (final i in shown)
            NavigationDestination(
              icon: Icon(riderTabs[i].icon),
              selectedIcon: Icon(riderTabs[i].selectedIcon),
              label: riderTabs[i].label,
            ),
        ],
      ),
    );
  }
}

/// Whether the last answer from `/api/rider/me` was no usable answer: no
/// connection, or a 5xx (see [ApiException.transient]).
bool showsOfflineBanner(AsyncValue<RiderMe> me) {
  final error = me.error;
  return me.hasError && error is ApiException && error.transient;
}

/// Shown when the last `/api/rider/me` could not reach the server but the
/// rider's own data from before is still on screen (R15). Anything else the
/// server says (401, 403, 404, not_configured) is the router's business, not a banner.
class OfflineBanner extends ConsumerWidget {
  const OfflineBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(meProvider);
    if (!showsOfflineBanner(me)) return const SizedBox.shrink();
    final noSignal = (me.error as ApiException).status == 0;
    final c = context.colors;
    return Material(
      color: c.pop,
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 6, 8, 6),
          child: Row(
            children: [
              Icon(Icons.cloud_off_rounded, size: 18, color: c.popInk),
              const SizedBox(width: 10),
              Expanded(
                child: Semantics(
                  liveRegion: true,
                  child: Text(
                    noSignal
                        ? 'No connection — showing your last status'
                        : "Can't reach Deligro — showing your last status",
                    style: TextStyle(
                      color: c.popInk,
                      fontWeight: FontWeight.w700,
                      fontSize: 13.5,
                    ),
                  ),
                ),
              ),
              if (me.isLoading)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                )
              else
                TextButton(
                  key: const Key('offline-retry'),
                  onPressed: () => ref.invalidate(meProvider),
                  style: TextButton.styleFrom(
                    foregroundColor: c.popInk,
                    minimumSize: const Size(48, 48),
                  ),
                  child: Text('Try again'),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
